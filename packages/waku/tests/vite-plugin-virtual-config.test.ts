import { createServer, isRunnableDevEnvironment } from 'vite';
import { expect, onTestFinished, test } from 'vitest';
import { resolveConfig } from '../src/lib/utils-build/config.js';
import { virtualConfigPlugin } from '../src/lib/vite-plugins/virtual-config.js';

test('exposes the directories in vite.root by their paths from the working directory', async () => {
  const server = await createServer({
    configFile: false,
    logLevel: 'silent',
    server: { middlewareMode: true, ws: false },
    plugins: [virtualConfigPlugin(resolveConfig({ distDir: 'out', vite: { root: 'app' } }))],
  });
  onTestFinished(() => server.close());
  const environment = server.environments.ssr;
  if (!isRunnableDevEnvironment(environment)) {
    throw new Error('expected a runnable environment');
  }
  const { config } = await environment.runner.import('virtual:vite-rsc-waku/config');

  expect(config).toMatchObject({
    srcDir: 'app/src',
    distDir: 'app/out',
    privateDir: 'app/private',
  });
});
