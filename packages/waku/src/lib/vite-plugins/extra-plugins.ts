import react from '@vitejs/plugin-react';
import type { Plugin, PluginOption } from 'vite';
import type { Config } from '../../config.js';

const flattenPlugins = async (plugins: PluginOption[]): Promise<Plugin[]> => {
  const flattened = await Promise.all(
    plugins.map(async (option) => {
      const plugin = await option;
      return Array.isArray(plugin) ? flattenPlugins(plugin) : plugin || [];
    }),
  );
  return flattened.flat();
};

export async function extraPlugins(config: Required<Config>): Promise<Plugin[]> {
  const plugins = await flattenPlugins(config.vite?.plugins ?? []);
  const hasReactPlugin = plugins.some((p) => 'name' in p && p.name.startsWith('vite:react'));
  return hasReactPlugin ? plugins : [...plugins, ...react()];
}
