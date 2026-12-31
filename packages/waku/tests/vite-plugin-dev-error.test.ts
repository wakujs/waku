import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import rsc from '@vitejs/plugin-rsc';
import type { ErrorPayload } from 'vite';
import { createServer, isRunnableDevEnvironment, normalizePath } from 'vite';
import { expect, onTestFinished, test, vi } from 'vitest';
import { devErrorPlugin } from '../src/lib/vite-plugins/dev-error.js';

const reportModuleError = async (
  file: string,
  source: string,
  privateDir = 'private',
  links: Record<string, string> = {},
  configuredRoot = '.',
) => {
  const tempDir = realpathSync(mkdtempSync(path.join(tmpdir(), 'waku-dev-error-')));
  // macOS keeps temporary folders under `/private`, so the root can have the name of privateDir
  const root = normalizePath(path.join(tempDir, 'private/app'));
  const osPath = path.join(root, file);
  mkdirSync(path.dirname(osPath), { recursive: true });
  writeFileSync(osPath, source);
  mkdirSync(root, { recursive: true });
  for (const [link, target] of Object.entries(links)) {
    mkdirSync(path.dirname(path.join(root, link)), { recursive: true });
    symlinkSync(path.join(root, target), path.join(root, link), 'junction');
  }
  const vite = { root: path.join(root, configuredRoot) };
  const cwd = process.cwd();
  process.chdir(path.dirname(vite.root));
  const server = await createServer({
    root: vite.root,
    configFile: false,
    logLevel: 'silent',
    server: { middlewareMode: true, ws: false },
    plugins: [rsc({ serverHandler: false }), devErrorPlugin({ privateDir, vite })],
  });
  onTestFinished(async () => {
    await server.close();
    process.chdir(cwd);
    rmSync(tempDir, { recursive: true, force: true });
  });
  const sendToBrowser = vi.spyOn(server.environments.client.hot, 'send');
  const environment = server.environments.rsc!;
  if (!isRunnableDevEnvironment(environment)) {
    throw new Error('expected a runnable environment');
  }
  const error: Error = await environment.runner.import(normalizePath(osPath)).then(
    () => {
      throw new Error('expected the module to fail');
    },
    (e) => e,
  );
  environment.hot.api.innerEmitter.emit(
    'waku:dev-error',
    { message: error.message, stack: error.stack },
    { send: () => {} },
  );
  expect(sendToBrowser).toHaveBeenCalledOnce();
  return sendToBrowser.mock.calls[0]![0] as unknown as ErrorPayload;
};

test.each(['src/page.ts', 'src/my-private/page.ts'])(
  'sends the message and the stack of an error in %s',
  async (file) => {
    const payload = await reportModuleError(file, "throw new Error('no such post');");
    expect(payload.type).toBe('error');
    expect(payload.err.message).toBe('no such post');
    expect(payload.err.stack).toContain(file);
  },
);

test('sends a compile error without terminal colors', async () => {
  vi.stubEnv('NO_COLOR', undefined);
  vi.stubEnv('FORCE_COLOR', '1');
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const payload = await reportModuleError('src/page.ts', 'export const page = 1 +;');
  expect(payload.err.message).toContain('export const page = 1 +;');
  expect(JSON.stringify(payload)).not.toContain('\\u001b');
});

test.each<[string, string, Record<string, string>?, string?]>([
  ['private/secret.ts', 'private'],
  ['private/secret.mjs', 'private'],
  ['../app-secrets/secret.ts', '../app-secrets'],
  ['../../store/secret.ts', 'private', { private: '../../store' }],
  [
    '../../store/secret.ts',
    '../secrets',
    { '../../links/app': '.', '../secrets': '../../store' },
    '../../links/app',
  ],
  [
    '../../links/store/secret.ts',
    '../secrets',
    { '../../links/app': '.', '../../links/secrets': '../../links/store' },
    '../../links/app',
  ],
])('keeps the source of %s from the browser', async (file, privateDir, links, configuredRoot) => {
  const payload = await reportModuleError(
    file,
    'export const secret = 1 +;',
    privateDir,
    links,
    configuredRoot,
  );
  expect(payload.err.message).toContain('See the terminal');
  expect(JSON.stringify(payload)).not.toContain('secret = 1');
});

test('keeps an error thrown in a folder that privateDir links to from the browser', async () => {
  const payload = await reportModuleError(
    'src/server/secret.ts',
    "throw new Error('secret = 1');",
    'private',
    { private: 'src/server' },
  );
  expect(payload.err.message).toContain('See the terminal');
  expect(JSON.stringify(payload)).not.toContain('secret = 1');
});
