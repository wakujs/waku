import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer, isRunnableDevEnvironment, normalizePath } from 'vite';
import { expect, onTestFinished, test } from 'vitest';
import type { Config } from '../src/config.js';
import { resolveConfig } from '../src/lib/utils-build/config.js';
import { getManagedServerEntry } from '../src/lib/utils-build/managed.js';
import { appEntriesPlugin } from '../src/lib/vite-plugins/app-entries.js';

const createEnhancer = (name: string) =>
  `export default (handlers) => ({ order: ['${name}', ...handlers.order] });`;

const createClientEnhancer = (name: string) =>
  `export default (next) => (options) => ['${name}', ...next(options)];`;

const createPackage = (name: string, files: Record<string, string>) => ({
  [`node_modules/${name}/package.json`]: JSON.stringify({
    name,
    type: 'module',
    exports: Object.fromEntries(Object.keys(files).map((file) => [`./${file}`, `./${file}.js`])),
  }),
  ...Object.fromEntries(
    Object.entries(files).map(([file, code]) => [`node_modules/${name}/${file}.js`, code]),
  ),
});

const loadVirtualModule = async (
  name: 'server-entry' | 'client-enhancer',
  config: Config,
  files: Record<string, string>,
) => {
  const root = normalizePath(realpathSync(mkdtempSync(path.join(tmpdir(), 'waku-managed-'))));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, code] of Object.entries({
    'stubs/waku.js': 'export const fsRouter = () => ({ order: [] });',
    'stubs/adapter.js': 'export default (handlers) => handlers;',
    ...files,
  })) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), code);
  }
  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    server: { middlewareMode: true, ws: false },
    environments: { rsc: { consumer: 'server' } },
    resolve: {
      alias: [
        { find: /^waku$/, replacement: `${root}/stubs/waku.js` },
        { find: 'waku/adapters/default', replacement: `${root}/stubs/adapter.js` },
      ],
    },
    plugins: [appEntriesPlugin(resolveConfig(config))],
  });
  onTestFinished(() => server.close());
  const rsc = server.environments.rsc!;
  if (!isRunnableDevEnvironment(rsc)) {
    throw new Error('expected a runnable environment');
  }
  return (await rsc.runner.import(`virtual:vite-rsc-waku/${name}`)).default;
};

const loadServerEntry = (config: Config, files: Record<string, string>) =>
  loadVirtualModule('server-entry', config, files);

const renderClientApp = async (config: Config, files: Record<string, string>) =>
  (await loadVirtualModule('client-enhancer', config, files))(() => [])({ rscEnhancers: [] });

test('getManagedServerEntry excludes test and spec files from middleware glob', () => {
  const entry = getManagedServerEntry('src', []);

  expect(entry).toContain('!/src/middleware/*.{test,spec}.');
});

test('applies the server enhancers in srcDir, sorted by path', async () => {
  const entry = await loadServerEntry(
    { srcDir: 'app' },
    {
      'app/extensions/b/server-enhancer.ts': createEnhancer('b'),
      'app/extensions/a/server-enhancer.js': createEnhancer('a'),
      'app/extensions/a/server-enhancer.test.js': createEnhancer('test'),
    },
  );

  expect(entry).toEqual({ order: ['a', 'b'] });
});

test('applies the enhancers of the configured extensions outside those in srcDir', async () => {
  const entry = await loadServerEntry(
    { unstable_extensions: ['package-b', 'package-a'] },
    {
      'src/extensions/app/server-enhancer.js': createEnhancer('app'),
      ...createPackage('package-a', { 'server-enhancer': createEnhancer('package-a') }),
      ...createPackage('package-b', { 'server-enhancer': createEnhancer('package-b') }),
    },
  );

  expect(entry).toEqual({ order: ['package-b', 'package-a', 'app'] });
});

test('applies the client enhancers of packages outside those in srcDir, sorted by path', async () => {
  const app = await renderClientApp(
    { unstable_extensions: ['package-b', 'package-a'] },
    {
      'src/extensions/b/client-enhancer.js': createClientEnhancer('b'),
      'src/extensions/a/client-enhancer.js': createClientEnhancer('a'),
      ...createPackage('package-a', { 'client-enhancer': createClientEnhancer('package-a') }),
      ...createPackage('package-b', { 'client-enhancer': createClientEnhancer('package-b') }),
    },
  );

  expect(app).toEqual(['package-b', 'package-a', 'a', 'b']);
});

test('accepts an extension package with only one of the two enhancers', async () => {
  const config = { unstable_extensions: ['client-only', 'server-only'] };
  const files = {
    ...createPackage('client-only', { 'client-enhancer': createClientEnhancer('client-only') }),
    ...createPackage('server-only', { 'server-enhancer': createEnhancer('server-only') }),
  };

  expect(await loadServerEntry(config, files)).toEqual({ order: ['server-only'] });
  expect(await renderClientApp(config, files)).toEqual(['client-only']);
});

test('fails for an extension package without an enhancer', async () => {
  await expect(
    loadServerEntry(
      { unstable_extensions: ['package-a'] },
      createPackage('package-a', { 'sever-enhancer': createEnhancer('package-a') }),
    ),
  ).rejects.toThrow('"package-a" has no "client-enhancer" or "server-enhancer" module.');
});

test('applies no client enhancer with a custom client entry', async () => {
  const app = await renderClientApp(
    {},
    {
      'src/waku.client.js': '',
      'src/extensions/a/client-enhancer.js': createClientEnhancer('a'),
    },
  );

  expect(app).toEqual([]);
});
