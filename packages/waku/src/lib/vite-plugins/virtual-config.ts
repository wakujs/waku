import path from 'node:path';
import { type Plugin, normalizePath } from 'vite';
import type { Config } from '../../config.js';

export function virtualConfigPlugin(config: Required<Config>): Plugin {
  const configModule = 'virtual:vite-rsc-waku/config';
  const getPathFromCwd = (dir: string) =>
    normalizePath(path.relative(process.cwd(), path.resolve(config.vite?.root ?? '', dir)));
  const runtimeConfig = {
    ...config,
    srcDir: getPathFromCwd(config.srcDir),
    distDir: getPathFromCwd(config.distDir),
    privateDir: getPathFromCwd(config.privateDir),
    vite: undefined,
  };
  return {
    name: 'waku:vite-plugins:virtual-config',
    resolveId(source, _importer, _options) {
      return source === configModule ? '\0' + configModule : undefined;
    },
    load(id) {
      if (id === '\0' + configModule) {
        return `
        export const config = ${JSON.stringify(runtimeConfig)};
        export const isBuild = ${JSON.stringify(this.environment.mode === 'build')};
      `;
      }
    },
  };
}
