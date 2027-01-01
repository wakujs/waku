import react from '@vitejs/plugin-react';
import type { Plugin, PluginOption } from 'vite';
import type { Config } from '../../config.js';

const flattenPlugins = (plugins: PluginOption[]): (Plugin | Promise<PluginOption>)[] =>
  plugins.flatMap((plugin) =>
    Array.isArray(plugin) ? flattenPlugins(plugin) : plugin ? [plugin] : [],
  );

const resolvePlugins = (plugins: PluginOption[]): Plugin[] | Promise<Plugin[]> => {
  const flat = flattenPlugins(plugins);
  if (
    flat.every(
      (plugin): plugin is Plugin => !('then' in plugin && typeof plugin.then === 'function'),
    )
  ) {
    return flat;
  }
  return Promise.all(flat).then(resolvePlugins);
};

const addDefaultReact = (plugins: Plugin[]) =>
  plugins.some((plugin) => plugin.name.startsWith('vite:react'))
    ? plugins
    : [...plugins, ...react()];

export function extraPlugins(config: Required<Config>): Plugin[] | Promise<Plugin[]> {
  const plugins = resolvePlugins(config.vite?.plugins ?? []);
  return Array.isArray(plugins) ? addDefaultReact(plugins) : plugins.then(addDefaultReact);
}
