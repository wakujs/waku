import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type BuildOptions = {
  srcDir: string;
  distDir: string;
  DIST_PUBLIC: string;
  serverless: boolean;
  buildTokenVar: string;
  buildToken?: string;
};

const DEFAULT_COMPATIBILITY_DATE = '2025-11-17';
const DEFAULT_COMPATIBILITY_FLAGS = ['nodejs_als'];
const DEFAULT_HTML_HANDLING = 'drop-trailing-slash';

// In the order wrangler looks for them.
const ROOT_CONFIG_FILES = ['wrangler.json', 'wrangler.jsonc', 'wrangler.toml'];

const readRootWranglerConfig = (): Record<string, unknown> | null => {
  for (const file of ROOT_CONFIG_FILES) {
    try {
      const filePath = path.resolve(file);
      if (!fs.existsSync(filePath)) {
        continue;
      }
      const content = fs.readFileSync(filePath, 'utf-8');
      const config: Record<string, unknown> = {};
      const nameMatch = content.match(
        /(?<![\w-])(?:"name"|name)\s*[:=]\s*"([^"]+)"/,
      );
      if (nameMatch) {
        config.name = nameMatch[1];
      }
      const dateMatch = content.match(
        /"?compatibility_date"?\s*[:=]\s*"([^"]+)"/,
      );
      if (dateMatch) {
        config.compatibility_date = dateMatch[1];
      }
      const flagsMatch = content.match(
        /"?compatibility_flags"?\s*[:=]\s*\[([^\]]*)\]/,
      );
      if (flagsMatch) {
        const flags = [...flagsMatch[1]!.matchAll(/"([^"]+)"/g)].map(
          (m) => m[1] as string,
        );
        if (flags.length > 0) {
          config.compatibility_flags = flags;
        }
      }
      return config;
    } catch {
      // Skip if can't be read
    }
  }
  return null;
};

const readProjectName = (
  rootConfig: Record<string, unknown> | null,
): string => {
  if (typeof rootConfig?.name === 'string') {
    return rootConfig.name;
  }
  try {
    const packageJsonPath = path.resolve('package.json');
    const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'));
    if (typeof packageJson.name === 'string') {
      return sanitizeWorkerName(packageJson.name);
    }
  } catch {
    // Fall back to default
  }
  return 'waku-project';
};

const getWranglerConfig = (
  serverless: boolean,
  assetsDirectory: string,
  main?: string,
  // Under `no_bundle`, wrangler finds the chunks only through `rules`, which
  // plain workerd refuses. Without both, each tool bundles `main` itself.
  noBundle = true,
): string => {
  const rootConfig = readRootWranglerConfig();
  const config: Record<string, unknown> = {
    $schema: 'node_modules/wrangler/config-schema.json',
    name: readProjectName(rootConfig),
    ...(main && { main }),
    ...(serverless && {
      compatibility_flags:
        (rootConfig?.compatibility_flags as string[]) ||
        DEFAULT_COMPATIBILITY_FLAGS,
    }),
    compatibility_date:
      (rootConfig?.compatibility_date as string) || DEFAULT_COMPATIBILITY_DATE,
    assets: {
      ...(serverless && { binding: 'ASSETS' }),
      directory: assetsDirectory,
      html_handling: DEFAULT_HTML_HANDLING,
    },
    ...(noBundle && {
      rules: [{ type: 'ESModule', globs: ['**/*.js', '**/*.mjs'] }],
      no_bundle: true,
    }),
  };
  return JSON.stringify(config, null, 2) + '\n';
};

// Writes the root config if there is none, and returns the one the user
// owns, if any.
const preBuild = async ({
  srcDir,
  distDir,
  DIST_PUBLIC,
  serverless,
}: BuildOptions): Promise<string | undefined> => {
  const mainEntry = path.resolve(path.join(srcDir, 'waku.server'));
  const generated = getWranglerConfig(
    serverless,
    `./${distDir}/${DIST_PUBLIC}`,
    serverless
      ? forceRelativePath(path.relative(process.cwd(), mainEntry))
      : undefined,
  );
  const rootConfigFile = ROOT_CONFIG_FILES.find((file) =>
    fs.existsSync(path.resolve(file)),
  );
  if (!rootConfigFile) {
    fs.writeFileSync(path.resolve('wrangler.jsonc'), generated);
    return;
  }
  // A root config identical to the one Waku generates came from an earlier
  // build, not from the user.
  const isGenerated =
    rootConfigFile === 'wrangler.jsonc' &&
    fs.readFileSync(path.resolve(rootConfigFile), 'utf-8') === generated;
  return isGenerated ? undefined : rootConfigFile;
};

const postBuild = async (
  { distDir, DIST_PUBLIC, serverless }: BuildOptions,
  userConfigFile: string | undefined,
) => {
  if (!serverless) {
    return;
  }
  // Posix paths: Node accepts them on Windows, and they read the same in logs.
  const previewConfigFile = path.posix.join(distDir, 'server', 'wrangler.json');
  const writesFallback = !fs.existsSync(previewConfigFile);
  if (writesFallback) {
    fs.mkdirSync(path.dirname(previewConfigFile), { recursive: true });
    const assetsDirectory = path.posix.relative(
      path.posix.join(distDir, 'server'),
      path.posix.join(distDir, DIST_PUBLIC),
    );
    // Fallback for the case without @cloudflare/vite-plugin.
    fs.writeFileSync(
      previewConfigFile,
      getWranglerConfig(true, assetsDirectory, 'index.js', false),
    );
  }
  const deployConfigFile = '.wrangler/deploy/config.json';
  const configPath = path.posix.relative(
    path.posix.dirname(deployConfigFile),
    previewConfigFile,
  );
  if (!fs.existsSync(deployConfigFile)) {
    fs.mkdirSync(path.dirname(deployConfigFile), { recursive: true });
    fs.writeFileSync(deployConfigFile, JSON.stringify({ configPath }));
  }
  if (
    writesFallback &&
    userConfigFile &&
    readRedirect(deployConfigFile) === configPath
  ) {
    console.warn(
      `[waku] ${deployConfigFile} sends a plain \`wrangler deploy\` to ${previewConfigFile}, ` +
        `which Waku generated with only the ASSETS binding, not to ${userConfigFile}. ` +
        `To deploy ${userConfigFile} instead, run \`wrangler deploy --config ${userConfigFile}\`; ` +
        `its \`main\` must then be built code, such as a Worker that imports ${path.posix.join(distDir, 'server', 'index.js')}.`,
    );
  }
};

const readRedirect = (deployConfigFile: string): unknown => {
  try {
    return JSON.parse(fs.readFileSync(deployConfigFile, 'utf-8')).configPath;
  } catch {
    return undefined;
  }
};

const withBuildToken = async (
  { distDir, buildTokenVar }: BuildOptions,
  run: (buildToken: string) => Promise<void>,
) => {
  const buildToken = randomBytes(16).toString('hex');
  const previewConfigFile = path.join(distDir, 'server', 'wrangler.json');
  const previewConfig = fs.existsSync(previewConfigFile)
    ? fs.readFileSync(previewConfigFile, 'utf-8')
    : undefined;
  if (previewConfig !== undefined) {
    const config = JSON.parse(previewConfig);
    if (config.vars && buildTokenVar in config.vars) {
      throw new Error(`${buildTokenVar} is reserved for the static build`);
    }
    fs.writeFileSync(
      previewConfigFile,
      JSON.stringify({
        ...config,
        vars: { ...config.vars, [buildTokenVar]: buildToken },
      }),
    );
  }
  try {
    await run(buildToken);
  } finally {
    if (previewConfig !== undefined) {
      fs.writeFileSync(previewConfigFile, previewConfig);
    }
  }
};

export default async function buildEnhancer(
  build: (utils: unknown, options: BuildOptions) => Promise<void>,
): Promise<typeof build> {
  return async (utils: unknown, options: BuildOptions) => {
    const userConfigFile = await preBuild(options);
    await withBuildToken(options, (buildToken) =>
      build(utils, { ...options, buildToken }),
    );
    await postBuild(options, userConfigFile);
  };
}

const forceRelativePath = (s: string) => (s.startsWith('.') ? s : './' + s);

const sanitizeWorkerName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/^-+|-+$/g, '');
