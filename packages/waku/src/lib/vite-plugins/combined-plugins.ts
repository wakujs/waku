import rsc from '@vitejs/plugin-rsc';
import type { PluginOption } from 'vite';
import type { Config } from '../../config.js';
import { runPreviewServer } from '../vite-rsc/preview.js';
import { adapterAliasPlugin } from './adapter-alias.js';
import { allowServerPlugin } from './allow-server.js';
import { appEntriesPlugin } from './app-entries.js';
import { buildIdPlugin } from './build-id.js';
import { buildMetadataPlugin } from './build-metadata.js';
import { devErrorPlugin } from './dev-error.js';
import { environmentsPlugin } from './environments.js';
import { extraPlugins } from './extra-plugins.js';
import { fsRouterTypegenPlugin } from './fs-router-typegen.js';
import { htmlShellPlugin } from './html-shell.js';
import { htmlTransformPlugin } from './html-transform.js';
import { patchReactDomPlugin } from './patch-react-dom.js';
import { patchRsdwPlugin } from './patch-rsdw.js';
import { privateDirPlugin } from './private-dir.js';
import { rscDevtoolsPlugin } from './rsc-devtools.js';
import { scanClientPlugin } from './scan-client.js';
import { staticBuildPlugin } from './static-build.js';
import { virtualConfigPlugin } from './virtual-config.js';

const hasPluginName = (plugin: PluginOption, name: string): boolean => {
  if (!plugin) {
    return false;
  }
  if (Array.isArray(plugin)) {
    return plugin.some((item) => hasPluginName(item, name));
  }
  return typeof plugin === 'object' && 'name' in plugin && plugin.name === name;
};

const excludeOverriddenPlugins = (
  config: Pick<Required<Config>, 'vite'>,
  plugins: PluginOption[],
) =>
  plugins.filter((plugin) => {
    if (!plugin || Array.isArray(plugin) || !('name' in plugin)) {
      return true;
    }
    return !hasPluginName(config.vite?.plugins, plugin.name);
  });

export function combinedPlugins(config: Required<Config>): PluginOption {
  const ourPlugins = [
    allowServerPlugin(), // apply `allowServer` DCE before "use client" transform
    rsc({
      serverHandler: false,
      keepUseClientProxy: true,
      useBuildAppHook: true,
      clientChunks: (meta) => meta.serverChunk,
    }),
    scanClientPlugin(),
    rscDevtoolsPlugin(),
    devErrorPlugin(config),
    buildIdPlugin(),
    environmentsPlugin(config),
    appEntriesPlugin(config),
    virtualConfigPlugin(config),
    adapterAliasPlugin(config),
    patchReactDomPlugin(),
    patchRsdwPlugin(),
    buildMetadataPlugin(config),
    staticBuildPlugin({
      ...config,
      startPreviewServer: () => runPreviewServer(combinedPlugins(config)),
    }),
    privateDirPlugin(config),
    htmlShellPlugin(),
    htmlTransformPlugin(),
    fsRouterTypegenPlugin({ srcDir: config.srcDir }),
  ];
  return [
    {
      name: 'waku:vite-plugins:root',
      enforce: 'pre',
      config: () =>
        config.vite?.root ? { root: config.vite.root, envDir: process.cwd() } : undefined,
    },
    extraPlugins(config),
    ...excludeOverriddenPlugins(config, ourPlugins),
  ];
}
