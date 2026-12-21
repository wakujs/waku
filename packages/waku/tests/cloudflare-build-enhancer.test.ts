import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import buildEnhancer from '../src/adapters/cloudflare-build-enhancer.js';
import type { BuildOptions } from '../src/adapters/cloudflare-build-enhancer.js';

const options: BuildOptions = {
  srcDir: 'src',
  distDir: 'dist',
  DIST_PUBLIC: 'public',
  serverless: true,
  buildTokenVar: 'BUILD_TOKEN',
};
const previewConfigFile = path.join('dist', 'server', 'wrangler.json');
const previewConfig = JSON.stringify({ name: 'app', vars: { GREETING: 'hi' } });
const readPreviewConfig = () => readFileSync(previewConfigFile, 'utf-8');

const cwd = process.cwd();

beforeEach(() => {
  process.chdir(mkdtempSync(path.join(tmpdir(), 'waku-cloudflare-')));
  mkdirSync(path.dirname(previewConfigFile), { recursive: true });
  writeFileSync(previewConfigFile, previewConfig);
});

afterEach(() => {
  process.chdir(cwd);
});

test('gives the preview worker a build token only while the build runs', async () => {
  let seen: { buildToken: string | undefined; vars: unknown } | undefined;
  const build = await buildEnhancer(async (_utils, { buildToken }) => {
    seen = { buildToken, vars: JSON.parse(readPreviewConfig()).vars };
  });
  await build(undefined, options);
  expect(seen?.buildToken).toMatch(/^[0-9a-f]{32}$/);
  expect(seen?.vars).toEqual({ GREETING: 'hi', BUILD_TOKEN: seen?.buildToken });
  expect(readPreviewConfig()).toBe(previewConfig);
});

test('refuses a preview config that already defines the build token', async () => {
  writeFileSync(
    previewConfigFile,
    JSON.stringify({ name: 'app', vars: { BUILD_TOKEN: 'checked-in' } }),
  );
  const inner = vi.fn(async () => {});
  const build = await buildEnhancer(inner);
  await expect(build(undefined, options)).rejects.toThrow(
    'BUILD_TOKEN is reserved for the static build',
  );
  expect(inner).not.toHaveBeenCalled();
});

test('removes the build token when the build fails', async () => {
  const build = await buildEnhancer(async () => {
    throw new Error('build failed');
  });
  await expect(build(undefined, options)).rejects.toThrow('build failed');
  expect(readPreviewConfig()).toBe(previewConfig);
});

test('reads the worker name from the name key only', async () => {
  // Without the preview config, the name comes from the root config. Other
  // keys that end in "name" come before it there.
  rmSync(previewConfigFile);
  writeFileSync(
    'wrangler.toml',
    [
      'vars = { app-name = "var", "app name" = "var" }',
      'route = { pattern = "example.com/*", zone_name = "example.com" }',
      'name = "app"',
    ].join('\n'),
  );
  const build = await buildEnhancer(async () => {});
  await build(undefined, options);
  expect(JSON.parse(readPreviewConfig()).name).toBe('app');
});

// The top-level keys plain workerd reads from a wrangler config; it refuses
// any other key (https://github.com/cloudflare/workerd/blob/main/src/workerd/server/cli/wrangler.rs).
const WORKERD_CONFIG_KEYS = [
  '$schema',
  'name',
  'main',
  'compatibility_date',
  'compatibility_flags',
  'vars',
  'secrets',
  'durable_objects',
  'exports',
  'migrations',
  'kv_namespaces',
  'r2_buckets',
  'triggers',
  'queues',
  'workflows',
  'd1_databases',
  'secrets_store_secrets',
  'ratelimits',
  'assets',
  'no_bundle',
];

test('writes a fallback config that plain workerd accepts', async () => {
  // Without @cloudflare/vite-plugin nothing writes the preview config.
  rmSync(previewConfigFile);
  const build = await buildEnhancer(async () => {});
  await build(undefined, options);
  const config = JSON.parse(readPreviewConfig());
  for (const key of Object.keys(config)) {
    expect(WORKERD_CONFIG_KEYS).toContain(key);
  }
  expect(config.no_bundle).toBeUndefined();
  expect(config.main).toBe('index.js');
});

const captureWarnings = () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  return () => {
    const calls = warn.mock.calls.map((args) => args.join(' '));
    warn.mockRestore();
    return calls;
  };
};

test('warns that wrangler deploy will skip a user root config', async () => {
  rmSync(previewConfigFile);
  writeFileSync(
    'wrangler.jsonc',
    JSON.stringify({
      name: 'app',
      main: './worker.ts',
      kv_namespaces: [{ binding: 'KV', id: 'kv' }],
    }),
  );
  const done = captureWarnings();
  const build = await buildEnhancer(async () => {});
  await build(undefined, options);
  const [warning, ...rest] = done();
  expect(rest).toEqual([]);
  expect(warning).toContain('dist/server/wrangler.json');
  expect(warning).toContain('wrangler deploy --config wrangler.jsonc');
  const redirect = JSON.parse(
    readFileSync(path.join('.wrangler', 'deploy', 'config.json'), 'utf-8'),
  );
  expect(redirect.configPath).toBe('../../dist/server/wrangler.json');
});

test('does not warn about the root config Waku generated', async () => {
  rmSync(previewConfigFile);
  const build = await buildEnhancer(async () => {});
  await build(undefined, options);
  // The next build starts from a clean dist but keeps the root config.
  rmSync('dist', { recursive: true });
  const done = captureWarnings();
  await build(undefined, options);
  expect(done()).toEqual([]);
});

test('does not warn when @cloudflare/vite-plugin wrote the preview config', async () => {
  writeFileSync('wrangler.jsonc', JSON.stringify({ name: 'app' }));
  const done = captureWarnings();
  const build = await buildEnhancer(async () => {});
  await build(undefined, options);
  expect(done()).toEqual([]);
});

test('does not warn when the deploy redirect points at another config', async () => {
  rmSync(previewConfigFile);
  writeFileSync('wrangler.jsonc', JSON.stringify({ name: 'app' }));
  mkdirSync(path.join('.wrangler', 'deploy'), { recursive: true });
  writeFileSync(
    path.join('.wrangler', 'deploy', 'config.json'),
    JSON.stringify({ configPath: '../../wrangler.jsonc' }),
  );
  const done = captureWarnings();
  const build = await buildEnhancer(async () => {});
  await build(undefined, options);
  expect(done()).toEqual([]);
});
