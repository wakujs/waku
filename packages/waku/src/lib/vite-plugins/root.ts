import type { Plugin } from 'vite';
import type { Config } from '../../config.js';

export function rootPlugin(config: Required<Config>): Plugin {
  return {
    name: 'waku:vite-plugins:root',
    enforce: 'pre',
    config() {
      if (config.vite?.root) {
        return { root: config.vite.root, envDir: process.cwd() };
      }
    },
  };
}
