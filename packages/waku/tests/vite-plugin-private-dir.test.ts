import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import rsc from '@vitejs/plugin-rsc';
import type { HotPayload, InlineConfig, ViteDevServer } from 'vite';
import { build, createServer, isFileLoadingAllowed, normalizePath, resolveConfig } from 'vite';
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest';
import {
  VITE_DEFAULT_FS_DENY_FOR_TEST,
  privateDirPlugin,
} from '../src/lib/vite-plugins/private-dir.js';

const root = normalizePath(
  realpathSync.native(mkdtempSync(path.join(tmpdir(), 'waku (private) [dir]+'))),
);
const inlineConfig = (overrides: InlineConfig = {}): InlineConfig => ({
  root,
  configFile: false,
  logLevel: 'silent',
  plugins: [privateDirPlugin({ privateDir: 'private' })],
  ...overrides,
});

let server: ViteDevServer;
let port: number;

const requestStatus = (rawPath: string, serverPort = port) =>
  new Promise<number>((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: serverPort, path: rawPath }, (res) => {
        res.resume();
        resolve(res.statusCode!);
      })
      .on('error', reject);
  });

const startRscServer = async () => {
  const rscRoot = normalizePath(mkdtempSync(path.join(tmpdir(), 'waku-rsc-')));
  mkdirSync(`${rscRoot}/private`);
  mkdirSync(`${rscRoot}/src`);
  writeFileSync(`${rscRoot}/private/secret.ts`, 'export const secret = 1;');
  writeFileSync(`${rscRoot}/src/page.ts`, 'export const page = 1;');
  const rscServer = await createServer({
    root: rscRoot,
    configFile: false,
    logLevel: 'silent',
    server: { host: '127.0.0.1' },
    plugins: [rsc({ serverHandler: false }), privateDirPlugin({ privateDir: 'private' })],
  });
  onTestFinished(async () => {
    await rscServer.close();
    rmSync(rscRoot, { recursive: true, force: true });
  });
  await rscServer.listen();
  const rscPort = (rscServer.httpServer!.address() as AddressInfo).port;
  return { rscRoot, rscServer, rscPort };
};

beforeAll(async () => {
  for (const [file, content] of [
    ['private/hi.txt', 'hello'],
    ['private/nested/.secret.json', '{}'],
    ['src/hi.txt', 'public'],
    ['.env', 'KEY=value'],
  ] as const) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  server = await createServer(
    inlineConfig({
      server: { host: '127.0.0.1' },
      resolve: { alias: [{ find: '/shared', replacement: `${root}/private` }] },
    }),
  );
  await server.listen();
  port = (server.httpServer!.address() as AddressInfo).port;
});

afterAll(async () => {
  await server.close();
  rmSync(root, { recursive: true, force: true });
});

test('refuses files under privateDir however the request names them', async () => {
  for (const rawPath of [
    '/private/hi.txt',
    '/private/nested/.secret.json',
    '/private/hi.txt?raw',
    '/%70rivate/hi.txt',
    `/@fs${pathToFileURL(root).pathname}/private/hi.txt`,
    encodeURI(`/@fs/../abcd${root}/private/hi.txt`),
    '/shared/hi.txt',
  ]) {
    expect(await requestStatus(rawPath), rawPath).toBe(403);
  }
});

test('refuses files under privateDir when the root is a symbolic link', async () => {
  const link = `${root}-link`;
  symlinkSync(root, link, 'junction');
  onTestFinished(() => unlinkSync(link));
  const linkServer = await createServer(
    inlineConfig({ root: link, server: { host: '127.0.0.1', fs: { allow: [link, root] } } }),
  );
  onTestFinished(() => linkServer.close());
  await linkServer.listen();
  const linkPort = (linkServer.httpServer!.address() as AddressInfo).port;
  for (const rawPath of [
    '/private/hi.txt',
    `/@fs${pathToFileURL(root).pathname}/private/hi.txt`,
    `/@fs${pathToFileURL(link).pathname}/private/hi.txt`,
  ]) {
    expect(await requestStatus(rawPath, linkPort), rawPath).toBe(403);
  }
  expect(await requestStatus('/src/hi.txt', linkPort)).toBe(200);
});

test('refuses files under a linked privateDir when the root is a symbolic link', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'waku-link-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(`${dir}/app`);
  symlinkSync(`${root}/private`, `${dir}/app/private`, 'junction');
  symlinkSync(`${dir}/app`, `${dir}/link`, 'junction');
  const linkServer = await createServer(
    inlineConfig({ root: `${dir}/link`, server: { host: '127.0.0.1' } }),
  );
  onTestFinished(() => linkServer.close());
  await linkServer.listen();
  const linkPort = (linkServer.httpServer!.address() as AddressInfo).port;
  expect(await requestStatus('/private/hi.txt', linkPort)).toBe(403);
});

test('keeps serving other files and routes', async () => {
  expect(await requestStatus('/src/hi.txt')).toBe(200);
  expect(await requestStatus('/private/account')).toBe(404);
});

test("keeps Vite's default deny list", async () => {
  expect(await requestStatus('/.env')).toBe(403);
  const config = await resolveConfig({ root, configFile: false, logLevel: 'silent' }, 'serve');
  expect(config.server.fs.deny).toEqual(VITE_DEFAULT_FS_DENY_FOR_TEST);
});

test("keeps the user's deny list", async () => {
  const config = await resolveConfig(
    inlineConfig({ server: { fs: { deny: ['*.secret'] } } }),
    'serve',
  );
  expect(config.server.fs.deny).toContain('*.secret');
  expect(config.server.fs.deny).not.toContain('.env');
  expect(isFileLoadingAllowed(config as never, `${root}/private/hi.txt`)).toBe(false);
  expect(isFileLoadingAllowed(config as never, `${root}/Private/hi.txt`)).toBe(false);
  expect(isFileLoadingAllowed(config as never, `${root}/src/hi.txt`)).toBe(true);
});

test('denies a custom privateDir only', async () => {
  const config = await resolveConfig(
    inlineConfig({ plugins: [privateDirPlugin({ privateDir: 'secrets' })] }),
    'serve',
  );
  expect(isFileLoadingAllowed(config as never, `${root}/secrets/hi.txt`)).toBe(false);
  expect(isFileLoadingAllowed(config as never, `${root}/private/hi.txt`)).toBe(true);
  expect(isFileLoadingAllowed(config as never, `${root}/src/secrets/hi.txt`)).toBe(true);
});

test('refuses client imports from privateDir in a root with a # in its path', async () => {
  const hashRoot = `${root}/src/c#`;
  mkdirSync(`${hashRoot}/private`, { recursive: true });
  writeFileSync(`${hashRoot}/private/secret.js`, 'export const secret = 1;');
  writeFileSync(`${hashRoot}/main.js`, "export * from './private/secret.js';");
  await expect(
    build(
      inlineConfig({
        root: hashRoot,
        build: { write: false, rollupOptions: { input: `${hashRoot}/main.js` } },
      }),
    ),
  ).rejects.toThrow('Load private directory in client side is not allowed');
});

test('refuses client imports from a privateDir that is a symbolic link', async () => {
  const linkRoot = `${root}/src/app`;
  mkdirSync(linkRoot);
  symlinkSync(`${root}/private`, `${linkRoot}/private`, 'junction');
  writeFileSync(`${linkRoot}/main.js`, "import './private/hi.txt?raw';");
  await expect(
    build(
      inlineConfig({
        root: linkRoot,
        build: { write: false, rollupOptions: { input: `${linkRoot}/main.js` } },
      }),
    ),
  ).rejects.toThrow('Load private directory in client side is not allowed');
});

test('refuses client imports from privateDir through another symbolic link', async () => {
  symlinkSync(`${root}/private`, `${root}/src/linked`, 'junction');
  // Vite resolves the links in an import unless its path starts with `/@fs/`
  for (const file of ['src/linked/hi.txt?raw', 'src/linked/hi.txt#?raw']) {
    await expect(
      server.environments.ssr.transformRequest(path.posix.join('/@fs/', root, file)),
      file,
    ).rejects.toThrow('Load private directory in client side is not allowed');
  }
});

test('refuses worker imports from privateDir', async () => {
  writeFileSync(`${root}/src/worker.js`, "import '../private/hi.txt?raw';");
  writeFileSync(
    `${root}/src/main.js`,
    "new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });",
  );
  await expect(
    build(
      inlineConfig({
        build: { write: false, rollupOptions: { input: `${root}/src/main.js` } },
      }),
    ),
  ).rejects.toThrow('Load private directory in client side is not allowed');
});

test('refuses an absolute privateDir', () => {
  expect(() => privateDirPlugin({ privateDir: `${root}/private` })).toThrow(
    'privateDir must be relative to the project root',
  );
});

test('refuses a request target that plugin-rsc cannot parse', async () => {
  const { rscPort } = await startRscServer();
  expect(await requestStatus('//', rscPort)).toBe(400);
});

test("keeps a private module's source from the browser when its transform fails", async () => {
  const { rscRoot, rscServer } = await startRscServer();
  const environment = rscServer.environments.rsc!;
  const file = `${rscRoot}/private/secret.ts`;
  // hotUpdate gets a changed file's modules only when the module graph has them
  await environment.transformRequest(file);
  const sendToBrowser = vi.spyOn(rscServer.environments.client.hot, 'send');
  // Vite ends a failed update by reporting the error on the environment's own
  // channel, which for `rsc` prints it in the terminal.
  const reported = new Promise<void>((resolve) => {
    vi.spyOn(environment.hot, 'send').mockImplementation((payload: HotPayload | string) => {
      if (typeof payload !== 'string' && payload.type === 'error') {
        resolve();
      }
    });
  });
  writeFileSync(file, 'export const secret = 1 +;');
  rscServer.watcher.emit('change', file);
  await reported;
  expect(JSON.stringify(sendToBrowser.mock.calls)).not.toContain('secret = 1');
});
