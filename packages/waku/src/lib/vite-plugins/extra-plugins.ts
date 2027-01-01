import react from '@vitejs/plugin-react';
import type { Plugin, PluginOption } from 'vite';
import type { Config } from '../../config.js';

const resolveExtraPlugins = (plugins: PluginOption[]): Plugin[] | Promise<Plugin[]> => {
  const flat = plugins.flat().filter((plugin) => !!plugin);
  if (flat.some(Array.isArray)) {
    return resolveExtraPlugins(flat);
  }
  if (
    flat.every(
      (plugin): plugin is Plugin => !('then' in plugin && typeof plugin.then === 'function'),
    )
  ) {
    return flat.some((plugin) => plugin.name.startsWith('vite:react'))
      ? flat
      : [...flat, ...react()];
  }
  return Promise.all(flat).then(resolveExtraPlugins);
};

export function extraPlugins(config: Required<Config>): Plugin[] | Promise<Plugin[]> {
  const { plugins } = config.vite ?? {};
  return resolveExtraPlugins(plugins ?? []);
}
