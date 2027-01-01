import react from '@vitejs/plugin-react';
import type { PluginOption } from 'vite';
import type { Config } from '../../config.js';

export function extraPlugins(config: Required<Config>): PluginOption {
  const plugins = [...(config.vite?.plugins ?? [])];
  const hasReactPlugin = plugins
    .flat()
    .some((p) => p && 'name' in p && p.name.startsWith('vite:react'));
  if (!hasReactPlugin) {
    plugins.push(react());
  }
  return plugins;
}
