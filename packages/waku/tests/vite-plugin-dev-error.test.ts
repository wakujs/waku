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
  linkTarget?: string,
  rootLink = '',
) => {
  const tempDir = realpathSync(mkdtempSync(path.join(tmpdir(), 'waku-dev-error-')));
  // macOS keeps temporary folders under `/private`, so the root can have the name of privateDir
  const root = normalizePath(path.join(tempDir, 'private/app'));
  const osPath = path.join(root, file);
  mkdirSync(path.dirname(osPath), { recursive: true });
  writeFileSync(osPath, source);
  const configuredRoot = path.join(root, rootLink);
  mkdirSync(root, { recursive: true });
  if (rootLink) {
    mkdirSync(path.dirname(configuredRoot), { recursive: true });
    symlinkSync(root, configuredRoot, 'junction');
  }
  if (linkTarget) {
    symlinkSync(path.join(root, linkTarget), path.join(configuredRoot, privateDir), 'junction');
  }
  const server = await createServer({
    root: configuredRoot,
    configFile: false,
    logLevel: 'silent',
    server: { middlewareMode: true, ws: false },
    plugins: [
      rsc({ serverHandler: false }),
      devErrorPlugin({ privateDir, vite: { root: configuredRoot } }),
    ],
  });
  onTestFinished(async () => {
    await server.close();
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

test.each([
  ['private/secret.ts', 'private', undefined, undefined],
  ['private/secret.mjs', 'private', undefined, undefined],
  ['../app-secrets/secret.ts', '../app-secrets', undefined, undefined],
  ['../../store/secret.ts', 'private', '../../store', undefined],
  ['../../store/secret.ts', '../secrets', '../../store', '../../links/app'],
])('keeps the source of %s from the browser', async (file, privateDir, linkTarget, rootLink) => {
  const payload = await reportModuleError(
    file,
    'export const secret = 1 +;',
    privateDir,
    linkTarget,
    rootLink,
  );
  expect(payload.err.message).toContain('See the terminal');
  expect(JSON.stringify(payload)).not.toContain('secret = 1');
});
