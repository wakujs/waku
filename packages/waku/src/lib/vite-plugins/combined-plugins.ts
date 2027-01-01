import rsc from '@vitejs/plugin-rsc';
import type { Plugin, PluginOption } from 'vite';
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
import { rootPlugin } from './root.js';
import { rscDevtoolsPlugin } from './rsc-devtools.js';
import { scanClientPlugin } from './scan-client.js';
import { staticBuildPlugin } from './static-build.js';
import { virtualConfigPlugin } from './virtual-config.js';

const excludeOverriddenPlugins = (plugins: Plugin[], ourPlugins: (Plugin | Plugin[])[]) =>
  ourPlugins.filter(
    (plugin) => Array.isArray(plugin) || !plugins.some((p) => p.name === plugin.name),
  );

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
  const root = rootPlugin(config);
  const plugins = extraPlugins(config);
  const combine = (plugins: Plugin[]) => [
    plugins,
    ...excludeOverriddenPlugins(plugins, ourPlugins),
  ];
  return Array.isArray(plugins) ? [root, ...combine(plugins)] : [root, plugins.then(combine)];
}
