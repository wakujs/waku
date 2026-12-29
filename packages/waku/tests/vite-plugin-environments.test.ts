import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { UserConfig } from 'vite';
import { resolveConfig as resolveViteConfig } from 'vite';
import { expect, onTestFinished, test, vi } from 'vitest';
import type { Config } from '../src/config.js';
import * as internals from '../src/internals.js';
import { environmentsPlugin } from '../src/lib/vite-plugins/environments.js';
import { unstable_resolveConfig as resolveConfig } from '../src/vite-plugins.js';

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

test('processes dependencies with a waku peer dependency in the dev server environments', async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'waku-environments-')));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const writePackageJson = (dir: string, packageJson: object) => {
    mkdirSync(path.join(root, dir), { recursive: true });
    writeFileSync(path.join(root, dir, 'package.json'), JSON.stringify(packageJson));
  };
  writePackageJson('.', { dependencies: { 'waku-extension': '1.0.0', other: '1.0.0' } });
  writePackageJson('node_modules/waku-extension', {
    name: 'waku-extension',
    peerDependencies: { waku: '*' },
  });
  writePackageJson('node_modules/other', { name: 'other' });
  const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
  onTestFinished(() => cwd.mockRestore());

  const { environments } = await resolveViteConfig(
    { root, configFile: false, plugins: [environmentsPlugin(resolveConfig({}))] },
    'serve',
  );

  expect(environments.rsc!.resolve.noExternal).toEqual(['waku-extension', 'waku']);
  expect(environments.ssr!.resolve.noExternal).toEqual(['waku-extension', 'waku']);
});
