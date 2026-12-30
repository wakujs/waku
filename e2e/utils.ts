import { exec, execFile, spawn } from 'node:child_process';
import type { ChildProcess, PromiseWithChild } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { info, notice, warning } from '@actions/core';
import { test as basicTest, expect } from '@playwright/test';
import type { ConsoleMessage, Page } from '@playwright/test';

declare global {
  var __WAKU_RSC_RELOAD_LISTENERS__: (() => void)[] | undefined;
  var __WAKU_REFETCH_RSC__: (() => void) | undefined;
  var __WAKU_TEST_FETCH_BODIES_BY_URL__: Map<string, Promise<string | undefined>> | undefined;
}

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

export const FETCH_ERROR_MESSAGES = {
  chromium: 'Failed to fetch',
  firefox: 'NetworkError when attempting to fetch resource.',
  webkit: 'Load failed',
};

const EXEC_TIMEOUT_MS = process.env.CI ? 120_000 : undefined;

export type TestOptions = {
  mode: 'DEV' | 'PRD';
  page: Page;
};

export const getAvailablePort = async (): Promise<number> => {
  // Start above 10080 to avoid browser-unsafe ports (e.g. 6665-6669, 10080)
  // that Chromium/Firefox refuse to connect to with ERR_UNSAFE_PORT.
  // Stay below the ephemeral ports, where Windows services listen. Linux starts them at 32768.
  const MIN_PORT = 10100;
  const MAX_PORT = 32768;
  const port = MIN_PORT + Math.floor(Math.random() * (MAX_PORT - MIN_PORT));
  return new Promise((resolve) => {
    const server = createServer();
    server.unref();
    server.on('error', () => {
      server.close(() => resolve(getAvailablePort()));
    });
    server.listen(port, () => {
      server.close(() => resolve(port));
    });
  });
};

const PORT_WAIT_TIMEOUT_MS = 30_000;

export const waitForPortReady = async (port: number): Promise<void> =>
  new Promise((resolve, reject) => {
    const start = Date.now();
    const tryConnect = () => {
      const socket = createConnection(port);
      socket.once('connect', () => {
        socket.end();
        resolve();
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() - start >= PORT_WAIT_TIMEOUT_MS) {
          reject(new Error(`Timeout while waiting for port ${port}`));
          return;
        }
        setTimeout(tryConnect, 200);
      });
    };
    tryConnect();
  });

// localhost can resolve to an address this machine cannot use (::1 with IPv6
// off), so happy eyeballs reports that failure alongside the real refusal.
const UNUSABLE_ADDRESS_CODES = new Set([
  'EADDRNOTAVAIL',
  'EAFNOSUPPORT',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

const isConnectionRefused = (err: NodeJS.ErrnoException): boolean => {
  const codes = (err instanceof AggregateError ? err.errors : [err]).map(
    (e: NodeJS.ErrnoException) => e.code,
  );
  return (
    codes.includes('ECONNREFUSED') &&
    codes.every(
      (code) => code === 'ECONNREFUSED' || (code !== undefined && UNUSABLE_ADDRESS_CODES.has(code)),
    )
  );
};

const waitForPortClosed = async (port: number): Promise<void> =>
  new Promise((resolve, reject) => {
    const start = Date.now();
    const retry = (reason: string) => {
      if (Date.now() - start >= PORT_WAIT_TIMEOUT_MS) {
        reject(new Error(`Timeout while waiting for port ${port} to close: ${reason}`));
        return;
      }
      setTimeout(tryConnect, 50);
    };
    const tryConnect = () => {
      const socket = createConnection(port);
      socket.setTimeout(1000, () => {
        socket.destroy();
        retry('connection attempt timed out');
      });
      socket.once('connect', () => {
        socket.destroy();
        retry('still accepting connections');
      });
      socket.once('error', (err) => {
        socket.destroy();
        if (isConnectionRefused(err)) {
          resolve();
        } else {
          retry(err.message);
        }
      });
    };
    tryConnect();
  });

export const runShell = (command: string, cwd: string): ChildProcess =>
  spawn(command, {
    cwd,
    shell: true,
    detached: process.platform !== 'win32',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

export const terminate = async (cp: ChildProcess): Promise<void> => {
  if (cp.exitCode !== null) {
    return;
  }
  if (process.platform === 'win32') {
    await execAsync(`taskkill /pid ${cp.pid} /t /f`);
  } else if (cp.pid) {
    process.kill(-cp.pid, 'SIGTERM');
  }
};

const unexpectedErrors: RegExp[] = [
  /^You did not run Node.js with the `--conditions react-server` flag/,
  /^\(node:14372\)/,
  /^Warning: Expected server HTML to contain a matching/,
];

export const ignoreErrors: RegExp[] = [
  /ExperimentalWarning: Custom ESM Loaders is an experimental feature and might change at any time/,
  /npm warn Unknown env config "verify-deps-before-run"\. This will stop working in the next major version of npm\./,
  /^(Error during rendering: )?Error: Unexpected error(\\n|\s)+at ThrowsComponent/,
  /^(Error during rendering: )?Error: Intentional render error(\\n|\s)+at ErrorRender/,
  /^Error: Input is required\b/,
  /^(Error during rendering: )?Error: 401 Unauthorized(\\n|\s)+at CheckIfAccessDenied/,
  /^(Error during rendering: )?Error: Not Found(\\n|\s)+at SyncPage/,
  /^(Error during rendering: )?Error: Not Found(\\n|\s)+at AsyncPage/,
  /^(Error during rendering: )?Error: Not Found(\\n|\s)+at info/,
  /^(Error during rendering: )?Error: Redirect(\\n|\s)+at info/,
  // FIXME Is this too general and miss meaningful errors?
  /^(Error during rendering: )?\[Error: An error occurred in the Server Components render\./,
  // XXX Is it okay to ignore this error?
  /^Error: pathname must start with basePath: \/favicon\.ico(\\n|\s)+at removeBase/,
];

export function debugChildProcess(cp: ChildProcess, sourceFile: string) {
  cp.stdout?.on('data', (data) => {
    const str = data.toString();
    expect(unexpectedErrors.some((re) => re.test(str))).toBeFalsy();
    if (ignoreErrors.some((re) => re.test(str))) {
      return;
    }
    info(`(${sourceFile}) stdout: ${str}`);
  });

  cp.stderr?.on('data', (data) => {
    const str = data.toString();
    expect(unexpectedErrors.some((re) => re.test(str))).toBeFalsy();
    if (ignoreErrors.some((re) => re.test(str))) {
      return;
    }
    // Reserve error annotations for failed tests; stderr can be intentional.
    warning(`stderr: ${str}`, {
      title: 'Child Process Error',
      file: sourceFile,
    });
  });
}

// Experimental React starts a same-document navigation with info
// 'react-transition' after a transition has been pending for 100ms. WebKit
// accepts that policy check and then never commits it, so Playwright waits
// forever on the next locator action. Repeating the current history entry
// makes WebKit emit the commit. Stable and canary builds accept the indicator
// option and never call it, so this stays off for those versions.
const reactDomVersion = (
  createRequire(fileURLToPath(new URL('../packages/waku/package.json', import.meta.url)))(
    'react-dom/package.json',
  ) as { version: string }
).version;
const flushExperimentalTransitionNavigation = reactDomVersion.includes('experimental');
const flushReactTransitionNavigation = () => {
  if (!window.navigation) {
    return;
  }
  let reactTransition = false;
  window.navigation.addEventListener('navigate', (event) => {
    reactTransition = event.info === 'react-transition';
  });
  window.navigation.addEventListener('navigatesuccess', () => {
    if (!reactTransition) {
      return;
    }
    reactTransition = false;
    window.history.replaceState(window.history.state, '', window.location.href);
  });
};

export const test = basicTest.extend<Omit<TestOptions, 'mode'>, Pick<TestOptions, 'mode'>>({
  mode: ['DEV', { option: true, scope: 'worker' }],
  context: async ({ context }, contextUse) => {
    if (flushExperimentalTransitionNavigation) {
      await context.addInitScript(flushReactTransitionNavigation);
    }
    await contextUse(context);
  },
  page: async ({ page }, pageUse, testInfo) => {
    const callback = (msg: ConsoleMessage) => {
      if (unexpectedErrors.some((re) => re.test(msg.text()))) {
        throw new Error(msg.text());
      }
      console.log(`(${testInfo.title}) ${msg.type()}: ${msg.text()}`);
    };
    page.on('console', callback);
    await pageUse(page);
    if (testInfo.status !== testInfo.expectedStatus) {
      const requests = await page.requests().catch(() => []);
      notice(
        JSON.stringify({
          url: page.url(),
          requests: requests
            .filter((r) => r.failure() || r.timing().responseEnd < 0)
            .slice(-10)
            .map((r) => ({
              type: r.resourceType(),
              method: r.method(),
              url: r.url(),
              failure: r.failure()?.errorText,
              responseStarted: r.timing().responseStart >= 0,
            })),
        }),
        { title: `Browser requests: ${testInfo.title}`, file: testInfo.file },
      );
    }
    page.off('console', callback);
  },
});

// Vite's temporary port-availability listeners can pass the TCP check.
const waitForServerReadyMessage = async (cp: ChildProcess) => {
  const readyMessage = 'ready: Listening on ';
  let output = '';
  let ready = false;
  const onOutput = (data: Buffer) => {
    output += data.toString();
    ready ||= output.includes(readyMessage);
    output = output.slice(-readyMessage.length);
  };
  cp.stdout?.on('data', onOutput);
  try {
    await expect.poll(() => ready, { timeout: PORT_WAIT_TIMEOUT_MS }).toBe(true);
  } finally {
    cp.stdout?.off('data', onOutput);
  }
};

type BuildResult = { stdout: string; stderr: string };

const isRunning = (pidFile: string) => {
  try {
    return process.kill(Number(readFileSync(pidFile, 'utf8')), 0);
  } catch {
    return false;
  }
};

// Every browser project uses the same fixture dir, in its own worker process.
// The first worker to get here builds and the others wait for its result, so
// that no worker deletes a dist another one is serving. Playwright empties the
// output dir when a run starts, so every run builds again. UI mode empties it
// only when it opens: reopen it to rebuild after a source change.
const buildOnce = async (
  fixtureDir: string,
  build: () => PromiseWithChild<BuildResult>,
): Promise<BuildResult> => {
  const buildsDir = join(test.info().project.outputDir, '.builds');
  const lockFile = join(buildsDir, `${basename(fixtureDir)}.lock`);
  const resultFile = join(buildsDir, `${basename(fixtureDir)}.json`);
  mkdirSync(buildsDir, { recursive: true });
  while (!existsSync(resultFile)) {
    try {
      writeFileSync(lockFile, String(process.pid), { flag: 'wx' });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw err;
      }
      if (!isRunning(lockFile) && existsSync(lockFile) && !existsSync(resultFile)) {
        throw new Error(`The worker building ${fixtureDir} exited before it finished`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
      continue;
    }
    let building: PromiseWithChild<BuildResult> | undefined;
    const release = () => {
      building?.child.kill('SIGKILL');
      rmSync(lockFile, { force: true });
    };
    // A worker exits mid-build when its hook times out.
    process.once('exit', release);
    try {
      building = build();
      const result = await building;
      // Rename, so that a waiting worker never reads a partial file.
      writeFileSync(`${resultFile}.tmp`, JSON.stringify(result));
      renameSync(`${resultFile}.tmp`, resultFile);
    } catch (err) {
      // Let the next worker try again.
      release();
      throw err;
    } finally {
      process.off('exit', release);
    }
  }
  return JSON.parse(readFileSync(resultFile, 'utf8'));
};

// `pnpm serve` could run an install first, when a spec has added a temporary fixture.
export const SERVE_CMD = 'node ./node_modules/serve/build/main.js';

export const prepareNormalSetup = (
  fixtureName: string,
  {
    fixtureDir: fixtureDirOverride,
    distDir = 'dist',
  }: { fixtureDir?: string; distDir?: string } = {},
) => {
  const waku = fileURLToPath(new URL('../packages/waku/dist/cli.js', import.meta.url));
  const fixtureDir =
    fixtureDirOverride ?? fileURLToPath(new URL('./fixtures/' + fixtureName, import.meta.url));
  const startApp = async (
    mode: 'DEV' | 'PRD' | 'STATIC',
    options?: {
      cmd?: string | undefined;
      portFlag?: string | undefined;
      onServerOutput?: (data: string) => void;
    },
  ) => {
    const buildResult =
      mode === 'DEV'
        ? undefined
        : await buildOnce(fixtureDir, () => {
            rmSync(join(fixtureDir, distDir), { recursive: true, force: true });
            // Without a shell, killing the child stops the build itself.
            return execFileAsync('node', [waku, 'build'], { cwd: fixtureDir });
          });
    let cmd: string;
    switch (mode) {
      case 'DEV':
        cmd = `node ${waku} dev`;
        break;
      case 'PRD':
        cmd = `node ${waku} start`;
        break;
      case 'STATIC':
        cmd = `${SERVE_CMD} ${distDir}/public`;
        break;
    }
    if (options?.cmd) {
      cmd = options.cmd;
    }
    const portFlag = options?.portFlag ?? '-p';
    const port = await getAvailablePort();
    const cp = runShell(`${cmd} ${portFlag} ${port}`, fixtureDir);
    debugChildProcess(cp, fileURLToPath(import.meta.url));
    if (options?.onServerOutput) {
      const callback = options.onServerOutput;
      cp.stdout?.on('data', (data) => callback(data.toString()));
      cp.stderr?.on('data', (data) => callback(data.toString()));
    }
    if (!options?.cmd && mode !== 'STATIC') {
      await waitForServerReadyMessage(cp);
    }
    await waitForPortReady(port);
    const stopApp = async () => {
      await terminate(cp);
      await waitForPortClosed(port);
    };
    return { port, stopApp, fixtureDir, buildResult };
  };
  return startApp;
};

const PACKAGE_INSTALL = {
  npm: `npm install --force`,
  pnpm: `pnpm install`,
  yarn: `yarn install`,
} as const;

const patchMonorepoPackageJson = (standaloneDir: string) => {
  const packagesDir = join(standaloneDir, 'packages');
  if (!existsSync(packagesDir)) {
    return;
  }
  const rootPackageJson = JSON.parse(readFileSync(join(standaloneDir, 'package.json'), 'utf8'));
  const reactVersion = rootPackageJson.dependencies.react;
  if (!reactVersion) {
    return;
  }
  for (const dir of readdirSync(packagesDir)) {
    const packageJsonFile = join(packagesDir, dir, 'package.json');
    if (!existsSync(packageJsonFile)) {
      continue;
    }
    let modified = false;
    const packageJson = JSON.parse(readFileSync(packageJsonFile, 'utf8'));
    for (const key of Object.keys(packageJson.dependencies || {})) {
      if (key.startsWith('react')) {
        if (packageJson.dependencies[key] !== reactVersion) {
          packageJson.dependencies[key] = reactVersion;
          modified = true;
        }
      }
    }
    if (modified) {
      writeFileSync(packageJsonFile, JSON.stringify(packageJson), 'utf8');
    }
  }
};

// pnpm 11 ignores package.json `pnpm.overrides`. Standalone installs need the
// same block from the repo's pnpm-workspace.yaml, plus the packed waku tarball.
const readPnpmWorkspaceOverrides = async (): Promise<Record<string, string>> => {
  const { stdout } = await execAsync('pnpm config list --json --location project', {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    timeout: EXEC_TIMEOUT_MS,
  });
  return JSON.parse(stdout).overrides ?? {};
};

const writePnpmWorkspaceFile = (
  standaloneDir: string,
  overrides: Record<string, string>,
  workspaces: unknown,
) => {
  const lines = ['linkWorkspacePackages: true'];
  if (Array.isArray(workspaces) && workspaces.length > 0) {
    lines.push('packages:');
    for (const pattern of workspaces) {
      lines.push(`  - ${JSON.stringify(String(pattern))}`);
    }
  }
  lines.push('overrides:');
  for (const [key, value] of Object.entries(overrides)) {
    lines.push(`  ${JSON.stringify(key)}: ${JSON.stringify(value)}`);
  }
  writeFileSync(join(standaloneDir, 'pnpm-workspace.yaml'), `${lines.join('\n')}\n`);
};

export const makeTempDir = (prefix: string): string => {
  // GitHub Action on Windows doesn't support mkdtemp on global temp dir,
  // Which will cause files in `src` folder to be empty. I don't know why
  const tmpDir = process.env.TEMP_DIR || tmpdir();
  return mkdtempSync(join(tmpDir, prefix));
};

export const prepareStandaloneSetup = (fixtureName: string) => {
  const wakuDir = fileURLToPath(new URL('../packages/waku', import.meta.url));
  const { version } = createRequire(import.meta.url)(join(wakuDir, 'package.json'));
  const fixtureDir = fileURLToPath(new URL('./fixtures/' + fixtureName, import.meta.url));
  const standaloneDirMap = new Map<'npm' | 'pnpm' | 'yarn', string>();
  const builtModeMap = new Map<'npm' | 'pnpm' | 'yarn', 'PRD' | 'STATIC'>();
  const startApp = async (
    mode: 'DEV' | 'PRD' | 'STATIC',
    packageManager: 'npm' | 'pnpm' | 'yarn' = 'pnpm',
    packageDir = '',
  ) => {
    const wakuPackageDir = (): string => {
      if (!standaloneDir) {
        throw new Error('standaloneDir is not set');
      }
      return packageManager !== 'pnpm' ? standaloneDir : join(standaloneDir, packageDir);
    };
    let standaloneDir = standaloneDirMap.get(packageManager);
    if (!standaloneDir) {
      standaloneDir = makeTempDir(fixtureName);
      standaloneDirMap.set(packageManager, standaloneDir);
      const copyLabel = `[e2e] copy fixture (${fixtureName})`;
      console.time(copyLabel);
      const excludedDirNames = new Set(['node_modules', 'dist']);
      cpSync(fixtureDir, standaloneDir, {
        filter: (src) =>
          relative(fixtureDir, src)
            .split(sep)
            .every((part) => !excludedDirNames.has(part)),
        recursive: true,
      });
      console.timeEnd(copyLabel);
      const packLabel = `[e2e] pack waku (${packageManager})`;
      console.time(packLabel);
      await execAsync(`pnpm pack --pack-destination ${standaloneDir}`, {
        cwd: wakuDir,
        timeout: EXEC_TIMEOUT_MS,
      });
      console.timeEnd(packLabel);
      const wakuPackageTgz = join(standaloneDir, `waku-${version}.tgz`);
      const rootPkg = JSON.parse(
        readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'),
      );
      const pnpmOverrides: Record<string, string> = {
        vite: createRequire(join(wakuDir, 'package.json'))('vite/package.json').version as string,
        ...(await readPnpmWorkspaceOverrides()),
        waku: `file:${wakuPackageTgz}`,
      };
      for (const file of readdirSync(standaloneDir, {
        encoding: 'utf8',
        recursive: true,
      })) {
        if (file.endsWith('package.json')) {
          const f = join(standaloneDir, file);
          const pkg = JSON.parse(readFileSync(f, 'utf8'));
          for (const deps of [pkg.dependencies, pkg.devDependencies]) {
            Object.keys(deps || {}).forEach((key) => {
              if (pnpmOverrides[key]) {
                deps[key] = pnpmOverrides[key];
              }
            });
          }
          if (file === 'package.json') {
            switch (packageManager) {
              case 'npm': {
                pkg.overrides = pnpmOverrides;
                break;
              }
              case 'pnpm': {
                // pnpm 11 reads overrides from pnpm-workspace.yaml, not package.json.
                writePnpmWorkspaceFile(standaloneDir, pnpmOverrides, pkg.workspaces);
                break;
              }
              case 'yarn': {
                pkg.resolutions = pnpmOverrides;
                break;
              }
            }
            if (packageManager === 'pnpm') {
              pkg.packageManager = rootPkg.packageManager;
            }
          }
          writeFileSync(f, JSON.stringify(pkg, null, 2), 'utf8');
        }
      }
      if (packageManager !== 'pnpm') {
        patchMonorepoPackageJson(standaloneDir);
      }
      const installLabel = `[e2e] install (${packageManager})`;
      console.time(installLabel);
      await execAsync(PACKAGE_INSTALL[packageManager], {
        cwd: standaloneDir,
        timeout: EXEC_TIMEOUT_MS,
      });
      console.timeEnd(installLabel);
    }
    const waku = join(wakuPackageDir(), './node_modules/waku/dist/cli.js');
    if (mode !== 'DEV' && builtModeMap.get(packageManager) !== mode) {
      rmSync(`${join(standaloneDir, packageDir, 'dist')}`, {
        recursive: true,
        force: true,
      });
      const buildLabel = `[e2e] build (${packageManager}, ${mode})`;
      console.time(buildLabel);
      await execAsync(`node ${waku} build`, {
        cwd: join(standaloneDir, packageDir),
        timeout: EXEC_TIMEOUT_MS,
      });
      console.timeEnd(buildLabel);
      builtModeMap.set(packageManager, mode);
    }
    let cmd: string;
    switch (mode) {
      case 'DEV':
        cmd = `node ${waku} dev`;
        break;
      case 'PRD':
        cmd = `node ${waku} start`;
        break;
      case 'STATIC':
        cmd = `node ${join(standaloneDir, './node_modules/serve/build/main.js')} dist/public`;
        break;
    }
    const port = await getAvailablePort();
    // Assuming all commands support -p for port
    const cp = runShell(`${cmd} -p ${port}`, join(standaloneDir, packageDir));
    debugChildProcess(cp, fileURLToPath(import.meta.url));
    if (mode !== 'STATIC') {
      await waitForServerReadyMessage(cp);
    }
    await waitForPortReady(port);
    const stopApp = async () => {
      builtModeMap.delete(packageManager);
      await terminate(cp);
      await waitForPortClosed(port);
    };
    return { port, stopApp, standaloneDir };
  };
  return startApp;
};

export async function waitForHydration(page: Page) {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(
    () => {
      const el = document.querySelector('body');
      if (el) {
        const keys = Object.keys(el);
        return keys.some((key) => key.startsWith('__reactFiber'));
      }
    },
    null,
    { timeout: 20_000 },
  );
}

// Chromium can discard no-store streamed bodies before Playwright reads them.
export async function createFetchResponseReader(page: Page) {
  await page.addInitScript(() => {
    const bodiesByUrl = new Map<string, Promise<string | undefined>>();
    globalThis.__WAKU_TEST_FETCH_BODIES_BY_URL__ = bodiesByUrl;
    const fetchFn = window.fetch;
    window.fetch = (...args) => {
      const input = args[0];
      const url = new URL(input instanceof Request ? input.url : input, window.location.href).href;
      const responsePromise = fetchFn(...args);
      bodiesByUrl.set(
        url,
        responsePromise.then((response) => response.clone().text()).catch(() => undefined),
      );
      return responsePromise;
    };
  });
  return (url: string) =>
    page.evaluate(async (url) => {
      const body = await globalThis.__WAKU_TEST_FETCH_BODIES_BY_URL__?.get(url);
      if (body === undefined) {
        throw new Error(`No fetch response body for ${url}`);
      }
      return body;
    }, url);
}

// In WebKit + react@experimental, locator-based assertions can hang while
// Playwright waits for navigation to settle. This polls DOM text directly.
export const waitForSelectorText = async (page: Page, selector: string, text: string) => {
  await expect
    .poll(
      async () =>
        page.evaluate(
          (selector) => document.querySelector(selector)?.textContent ?? null,
          selector,
        ),
      { timeout: 10_000 },
    )
    .toBe(text);
};
