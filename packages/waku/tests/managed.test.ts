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

const loadServerEntry = async (config: Config, files: Record<string, string>) => {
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
  return (await rsc.runner.import('virtual:vite-rsc-waku/server-entry')).default;
};

test('getManagedServerEntry excludes test and spec files from middleware glob', () => {
  const entry = getManagedServerEntry('src', []);

  expect(entry).toContain('!/src/middleware/*.{test,spec}.');
});

test('applies the server enhancers in srcDir by default', async () => {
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

test('applies the configured server enhancers in order, each one once', async () => {
  const entry = await loadServerEntry(
    {
      unstable_serverEnhancers: [
        './src/extensions/b/server-enhancer.js',
        'some-package/server-enhancer',
        './src/extensions/*/server-enhancer.js',
      ],
    },
    {
      'src/extensions/a/server-enhancer.js': createEnhancer('a'),
      'src/extensions/b/server-enhancer.js': createEnhancer('b'),
      'node_modules/some-package/package.json': JSON.stringify({
        name: 'some-package',
        type: 'module',
        exports: { './server-enhancer': './server-enhancer.js' },
      }),
      'node_modules/some-package/server-enhancer.js': createEnhancer('package'),
    },
  );

  expect(entry).toEqual({ order: ['b', 'package', 'a'] });
});

test('rejects a server enhancer file that does not exist', async () => {
  await expect(
    loadServerEntry({ unstable_serverEnhancers: ['./src/missing.js'] }, {}),
  ).rejects.toThrow('/src/missing.js');
});
