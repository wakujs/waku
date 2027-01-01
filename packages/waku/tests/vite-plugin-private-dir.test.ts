import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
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

const startRscServer = async (overrides: InlineConfig = {}) => {
  const rscRoot = normalizePath(mkdtempSync(path.join(tmpdir(), 'waku-rsc&x-')));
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
    ...overrides,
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
    ['private#public/hi.html', 'public'],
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

test('protects a privateDir that is a symbolic link next to a symlinked root', async () => {
  const dir = normalizePath(realpathSync.native(mkdtempSync(path.join(tmpdir(), 'waku-link-'))));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ['app', 'links', 'store', 'vault']) {
    mkdirSync(`${dir}/${name}`);
    writeFileSync(`${dir}/${name}/hi.txt`, 'hello');
    writeFileSync(`${dir}/${name}/secret.ts`, 'export const secret = 1;');
  }
  symlinkSync(`${dir}/app`, `${dir}/links/app`, 'junction');
  symlinkSync(`${dir}/store`, `${dir}/secrets`, 'junction');
  symlinkSync(`${dir}/vault`, `${dir}/links/secrets`, 'junction');
  const linkServer = await createServer(
    inlineConfig({
      root: `${dir}/links/app`,
      server: { host: '127.0.0.1', fs: { allow: [dir] } },
      plugins: [privateDirPlugin({ privateDir: '../secrets' })],
    }),
  );
  onTestFinished(() => linkServer.close());
  await linkServer.listen();
  const linkPort = (linkServer.httpServer!.address() as AddressInfo).port;
  const dirPath = pathToFileURL(dir).pathname;
  for (const name of ['secrets', 'store', 'links/secrets', 'vault']) {
    expect(await requestStatus(`/@fs${dirPath}/${name}/hi.txt`, linkPort), name).toBe(403);
    await expect(
      linkServer.environments.client.transformRequest(`/@fs${dirPath}/${name}/secret.ts`),
      name,
    ).rejects.toThrow('Load private directory in client side is not allowed');
  }
});

test('refuses files under privateDir through another symbolic link', async () => {
  mkdirSync(`${root}/node_modules`, { recursive: true });
  symlinkSync(root, `${root}/node_modules/app`, 'junction');
  symlinkSync(`${root}/private`, `${root}/src/linked`, 'junction');
  symlinkSync(`${root}/src`, `${root}/private/outside`, 'junction');
  symlinkSync(`${root}/private/hi.txt`, `${root}/src/linked-hi.txt`);
  symlinkSync(`${root}/private/hi.txt`, `${root}/src/page#1.html`);
  writeFileSync(`${root}/src/linked-hi.txt#public.html`, 'public');
  const rootPath = pathToFileURL(root).pathname;
  for (const rawPath of [
    `/@fs${rootPath}/node_modules/app/private/hi.txt`,
    '/node_modules/app/private/hi.txt',
    '/src/linked/hi.txt',
    '/src/linked/hi.txt?raw',
    '/src/linked/outside/hi.txt',
    '/src/linked-hi.txt',
    '/src/page%231.html',
  ]) {
    expect(await requestStatus(rawPath), rawPath).toBe(403);
  }
  expect(await requestStatus(`/@fs${rootPath}/node_modules/app/src/hi.txt`)).toBe(200);
  expect(await requestStatus('/src/linked-hi.txt%23public.html')).toBe(200);
  // Without `preserveSymlinks`, Vite resolves the link before the plugin loads the module
  const linkServer = await createServer(
    inlineConfig({
      server: { middlewareMode: true, ws: false },
      resolve: { preserveSymlinks: true },
    }),
  );
  onTestFinished(() => linkServer.close());
  for (const url of [
    '/src/linked/outside/hi.txt?raw',
    '/src/linked-hi.txt',
    '/src/linked-hi.txt?\n',
    '/src/linked-hi.txt#?raw',
  ]) {
    await expect(linkServer.environments.ssr.transformRequest(url), url).rejects.toThrow(
      'Load private directory in client side is not allowed',
    );
  }
});

test('checks a long path before the test times out', () => {
  const deepDir = `${root}/src/${'x/'.repeat(200)}`;
  mkdirSync(deepDir, { recursive: true });
  const { config } = server.environments.client;
  const longPath = deepDir + './'.repeat(20000);
  expect(isFileLoadingAllowed(config, `${longPath}hi.txt`)).toBe(true);
  expect(isFileLoadingAllowed(config, `${longPath}${'../'.repeat(201)}private/hi.txt`)).toBe(false);
});

test('keeps serving other files and routes', async () => {
  expect(await requestStatus('/src/hi.txt')).toBe(200);
  expect(await requestStatus('/private/account')).toBe(404);
  expect(await requestStatus('/private%23public/hi.html')).toBe(200);
});

test('builds client modules whose ID only looks like a path in privateDir', async () => {
  const virtualId = normalizePath(path.relative(process.cwd(), root)) + '/private/virtual';
  writeFileSync(
    `${root}/src/main.js`,
    `import '${virtualId}';
import './module.js?from=../../../private/hi.txt';
import '../private#public/module.js';`,
  );
  writeFileSync(`${root}/src/module.js`, 'console.log(1);');
  writeFileSync(`${root}/private#public/module.js`, 'console.log(2);');
  await build(
    inlineConfig({
      build: { write: false, rollupOptions: { input: `${root}/src/main.js` } },
      plugins: [
        privateDirPlugin({ privateDir: 'private' }),
        {
          name: 'virtual',
          enforce: 'pre',
          resolveId: (id) => (id === virtualId ? id : undefined),
          load: (id) => (id === virtualId ? 'console.log(3);' : undefined),
        },
      ],
    }),
  );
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
  expect(config.server.fs.deny).toEqual(['*.secret', expect.any(String)]);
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

test('protects privateDir in a root that a later plugin sets', async () => {
  const laterRoot = `${root}/src`;
  mkdirSync(`${laterRoot}/private`);
  writeFileSync(`${laterRoot}/private/secret.ts`, 'export const secret = 1;');
  const laterRootServer = await createServer(
    inlineConfig({
      server: { middlewareMode: true, ws: false },
      plugins: [
        privateDirPlugin({ privateDir: 'private' }),
        { name: 'later-root', config: { order: 'post', handler: () => ({ root: laterRoot }) } },
      ],
    }),
  );
  onTestFinished(() => laterRootServer.close());
  await expect(
    laterRootServer.environments.client.transformRequest('/private/secret.ts'),
  ).rejects.toThrow('Load private directory in client side is not allowed');
  expect(
    isFileLoadingAllowed(
      laterRootServer.environments.client.config,
      `${laterRoot}/private/secret.ts`,
    ),
  ).toBe(false);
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

test('refuses an absolute privateDir', () => {
  expect(() => privateDirPlugin({ privateDir: `${root}/private` })).toThrow(
    'privateDir must be relative to the project root',
  );
});

test("keeps private modules out of plugin-rsc's source map endpoint", async () => {
  const { rscRoot, rscServer, rscPort } = await startRscServer({
    resolve: { preserveSymlinks: true },
  });
  symlinkSync(`${rscRoot}/private/secret.ts`, `${rscRoot}/src/linked-secret.ts`);
  const requestSourceMapStatus = async (file: string, toFilename = (id: string) => id) => {
    const environment = rscServer.environments.rsc!;
    const id = (await environment.pluginContainer.resolveId(file))!.id;
    await environment.transformRequest(id);
    return requestStatus(
      `/__vite_rsc_findSourceMapURL?environmentName=Server&filename=${encodeURIComponent(toFilename(id))}`,
      rscPort,
    );
  };
  expect(await requestSourceMapStatus(`${rscRoot}/private/secret.ts`)).toBe(403);
  // Vite drops a timestamp when it looks up a module, also in the name of a directory
  expect(
    await requestSourceMapStatus(`${rscRoot}/private/secret.ts`, (id) =>
      id.replace('&', '&t=1234567890123&'),
    ),
  ).toBe(403);
  expect(await requestSourceMapStatus(`${rscRoot}/src/linked-secret.ts?a=/b`)).toBe(403);
  expect(await requestSourceMapStatus(`${rscRoot}/src/page.ts`)).toBe(200);
  renameSync(`${rscRoot}/private`, `${rscRoot}/moved`);
  symlinkSync(`${rscRoot}/moved`, `${rscRoot}/private`, 'junction');
  expect(await requestSourceMapStatus(`${rscRoot}/private/secret.ts`)).toBe(403);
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
