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
import rsc from '@vitejs/plugin-rsc';
import type { InlineConfig, ViteDevServer } from 'vite';
import {
  createServer,
  isFileLoadingAllowed,
  normalizePath,
  resolveConfig,
} from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  VITE_DEFAULT_FS_DENY_FOR_TEST,
  privateDirPlugin,
} from '../src/lib/vite-plugins/private-dir.js';

// The real temp path, so a symlinked tmpdir (as on macOS) does not change the results
const tmpRoot = realpathSync(tmpdir());
const root = normalizePath(
  mkdtempSync(path.join(tmpRoot, 'waku (private) [dir]+')),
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
    encodeURI(`/@fs${root}/private/hi.txt`),
    encodeURI(`/@fs/../abcd${root}/private/hi.txt`),
    '/shared/hi.txt',
    `/__vite_rsc_findSourceMapURL?environmentName=Server&filename=${encodeURIComponent(`${root}/PRIVATE/hi.txt`)}`,
  ]) {
    expect(await requestStatus(rawPath), rawPath).toBe(403);
  }
});

test('keeps serving other files and routes', async () => {
  expect(await requestStatus('/src/hi.txt')).toBe(200);
  expect(await requestStatus('/private/account')).toBe(404);
  expect(await requestStatus('//')).toBe(404);
});

test('follows a root that a later config hook sets', async () => {
  const movedServer = await createServer(
    inlineConfig({
      server: { host: '127.0.0.1' },
      plugins: [
        privateDirPlugin({ privateDir: 'private' }),
        {
          name: 'move-root',
          config: { order: 'post', handler: () => ({ root: `${root}/src` }) },
        },
      ],
    }),
  );
  await movedServer.listen();
  try {
    expect(
      await requestStatus(
        `/__vite_rsc_findSourceMapURL?environmentName=Server&filename=${encodeURIComponent(`${root}/src/private/hi.txt`)}`,
        (movedServer.httpServer!.address() as AddressInfo).port,
      ),
    ).toBe(403);
  } finally {
    await movedServer.close();
  }
});

test("keeps Vite's default deny list", async () => {
  expect(await requestStatus('/.env')).toBe(403);
  const config = await resolveConfig(
    { root, configFile: false, logLevel: 'silent' },
    'serve',
  );
  expect(config.server.fs.deny).toEqual(VITE_DEFAULT_FS_DENY_FOR_TEST);
});

test("keeps the user's deny list", async () => {
  const config = await resolveConfig(
    inlineConfig({ server: { fs: { deny: ['*.secret'] } } }),
    'serve',
  );
  expect(config.server.fs.deny).toEqual(['*.secret', expect.any(String)]);
  expect(isFileLoadingAllowed(config, `${root}/private/hi.txt`)).toBe(false);
  expect(isFileLoadingAllowed(config, `${root}/Private/hi.txt`)).toBe(false);
  expect(isFileLoadingAllowed(config, `${root}/src/hi.txt`)).toBe(true);
});

test('denies a custom privateDir only', async () => {
  const config = await resolveConfig(
    inlineConfig({ plugins: [privateDirPlugin({ privateDir: 'secrets' })] }),
    'serve',
  );
  expect(isFileLoadingAllowed(config, `${root}/secrets/hi.txt`)).toBe(false);
  expect(isFileLoadingAllowed(config, `${root}/private/hi.txt`)).toBe(true);
  expect(isFileLoadingAllowed(config, `${root}/src/secrets/hi.txt`)).toBe(true);
});

test('refuses an absolute privateDir', () => {
  expect(() => privateDirPlugin({ privateDir: `${root}/private` })).toThrow(
    'privateDir must be relative to the project root',
  );
});

const startRscServer = async (rscRoot: string) => {
  const rscServer = await createServer({
    root: rscRoot,
    configFile: false,
    logLevel: 'silent',
    server: { host: '127.0.0.1' },
    plugins: [
      rsc({ serverHandler: false }),
      privateDirPlugin({ privateDir: 'private' }),
    ],
  });
  await rscServer.listen();
  const rscPort = (rscServer.httpServer!.address() as AddressInfo).port;
  const environment = rscServer.environments.rsc!;
  return {
    rscPort,
    sourceMapStatus: async (file: string) => {
      const id = (await environment.pluginContainer.resolveId(file))!.id;
      await environment.transformRequest(id);
      return requestStatus(
        `/__vite_rsc_findSourceMapURL?environmentName=Server&filename=${encodeURIComponent(id)}`,
        rscPort,
      );
    },
    close: async () => {
      await rscServer.close();
      rmSync(rscRoot, { recursive: true, force: true });
    },
  };
};

test("keeps private modules out of plugin-rsc's source map endpoint", async () => {
  const rscRoot = normalizePath(mkdtempSync(path.join(tmpRoot, 'waku-rsc-')));
  mkdirSync(`${rscRoot}/private`);
  mkdirSync(`${rscRoot}/src`);
  writeFileSync(`${rscRoot}/private/secret.ts`, 'export const secret = 1;');
  writeFileSync(`${rscRoot}/src/page.ts`, 'export const page = 1;');
  const { sourceMapStatus, close } = await startRscServer(rscRoot);
  try {
    expect(await sourceMapStatus(`${rscRoot}/private/secret.ts`)).toBe(403);
    expect(await sourceMapStatus(`${rscRoot}/src/page.ts`)).toBe(200);
  } finally {
    await close();
  }
});

test('refuses a symlinked privateDir at its target', async () => {
  const rscRoot = normalizePath(mkdtempSync(path.join(tmpRoot, 'waku-rsc-')));
  mkdirSync(`${rscRoot}/vault`);
  writeFileSync(`${rscRoot}/vault/secret.ts`, 'export const secret = 1;');
  writeFileSync(`${rscRoot}/vault/hi.txt`, 'hello');
  symlinkSync(`${rscRoot}/vault`, `${rscRoot}/private`, 'junction');
  const { rscPort, sourceMapStatus, close } = await startRscServer(rscRoot);
  try {
    expect(await sourceMapStatus(`${rscRoot}/private/secret.ts`)).toBe(403);
    expect(
      await requestStatus(encodeURI(`/@fs${rscRoot}/vault/hi.txt`), rscPort),
    ).toBe(403);
  } finally {
    await close();
  }
});

test('refuses privateDir under a symlinked root in both forms', async () => {
  const realRoot = normalizePath(mkdtempSync(path.join(tmpRoot, 'waku-real-')));
  const linkRoot = `${realRoot}-link`;
  symlinkSync(realRoot, linkRoot, 'junction');
  try {
    for (const preserveSymlinks of [false, true]) {
      const linkServer = await createServer(
        inlineConfig({
          root: linkRoot,
          resolve: { preserveSymlinks },
          server: {
            host: '127.0.0.1',
            fs: { allow: [normalizePath(tmpRoot)] },
          },
        }),
      );
      await linkServer.listen();
      const linkPort = (linkServer.httpServer!.address() as AddressInfo).port;
      // Created after startup
      mkdirSync(`${realRoot}/private`, { recursive: true });
      writeFileSync(`${realRoot}/private/hi.txt`, 'hello');
      try {
        for (const rawPath of [
          '/private/hi.txt',
          encodeURI(`/@fs${linkRoot}/private/hi.txt`),
          encodeURI(`/@fs${realRoot}/private/hi.txt`),
          `/__vite_rsc_findSourceMapURL?environmentName=Server&filename=${encodeURIComponent(`${linkRoot}/private/hi.txt`)}`,
          `/__vite_rsc_findSourceMapURL?environmentName=Server&filename=${encodeURIComponent(`${realRoot}/private/hi.txt`)}`,
        ]) {
          expect(
            await requestStatus(rawPath, linkPort),
            `${rawPath} preserveSymlinks: ${preserveSymlinks}`,
          ).toBe(403);
        }
      } finally {
        await linkServer.close();
        rmSync(`${realRoot}/private`, { recursive: true, force: true });
      }
    }
  } finally {
    unlinkSync(linkRoot);
    rmSync(realRoot, { recursive: true, force: true });
  }
});
