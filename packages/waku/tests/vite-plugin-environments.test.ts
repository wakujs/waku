import type { Plugin, UserConfig } from 'vite';
import { resolveConfig as resolveViteConfig } from 'vite';
import { expect, test } from 'vitest';
import type { Config } from '../src/config.js';
import * as internals from '../src/internals.js';
import { environmentsPlugin } from '../src/lib/vite-plugins/environments.js';
import {
  unstable_combinedPlugins as combinedPlugins,
  unstable_resolveConfig as resolveConfig,
} from '../src/vite-plugins.js';

const runConfigHook = async (config: Config): Promise<UserConfig> => {
  const plugin = environmentsPlugin(resolveConfig(config));
  const hook = plugin.config;
  if (!(typeof hook === 'function')) {
    throw new Error('Plugin config is not defined');
  }
  return (await hook.call(
    {} as never,
    {},
    {
      command: 'build',
      mode: 'production',
    },
  )) as UserConfig;
};

test('internals exposes only runtime APIs', () => {
  expect(Object.keys(internals).sort()).toEqual([
    'unstable_constants',
    'unstable_consumeMultiplexedStream',
    'unstable_honoMiddleware',
    'unstable_produceMultiplexedStream',
  ]);
});

test('uses basePath as the default Vite base', async () => {
  const config = await runConfigHook({
    basePath: '/custom/base/',
  });

  expect(config.base).toBe('/custom/base/');
});

test('lets user-provided Vite base override basePath', async () => {
  const config = await runConfigHook({
    basePath: '/custom/base/',
    vite: {
      base: 'https://cdn.example.com/assets/',
    },
  });

  expect(config.base).toBe('https://cdn.example.com/assets/');
});

test('processes the configured extensions in the dev server environments', async () => {
  const { environments } = await resolveViteConfig(
    {
      configFile: false,
      plugins: [environmentsPlugin(resolveConfig({ unstable_extensions: ['some-extension'] }))],
    },
    'serve',
  );

  expect(environments.rsc!.resolve.noExternal).toContain('some-extension');
  expect(environments.ssr!.resolve.noExternal).toContain('some-extension');
});

test('scans the client enhancers of the app when the dev server starts', async () => {
  const { environments } = await resolveViteConfig(
    { configFile: false, plugins: [environmentsPlugin(resolveConfig({ srcDir: 'app' }))] },
    'serve',
  );

  expect(environments.client!.optimizeDeps.entries).toContain('app/extensions/*/client-enhancer.*');
});

test('lets the config hook of a user plugin read vite.root', async () => {
  let root: string | undefined;
  const userPlugin: Plugin = {
    name: 'user-plugin',
    config(config) {
      root = config.root;
    },
  };
  await resolveViteConfig(
    {
      configFile: false,
      plugins: [combinedPlugins(resolveConfig({ vite: { root: 'app', plugins: [userPlugin] } }))],
    },
    'serve',
  );

  expect(root).toBe('app');
});
