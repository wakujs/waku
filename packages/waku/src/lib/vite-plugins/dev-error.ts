import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import type { ErrorPayload, Plugin } from 'vite';
import { normalizePath } from 'vite';
import type { Config } from '../../config.js';
import { joinPath } from '../utils-isomorphic/path.js';
import { resolveRealPath } from './private-dir.js';

export function devErrorPlugin({
  privateDir,
  vite,
}: Pick<Required<Config>, 'privateDir' | 'vite'>): Plugin {
  const virtualModule = 'virtual:vite-rsc-waku/dev-error';
  return {
    name: 'waku:vite-plugins:dev-error',
    apply: 'serve',
    resolveId(source) {
      return source === virtualModule ? '\0' + virtualModule : undefined;
    },
    load(id) {
      if (id === '\0' + virtualModule) {
        return `
import.meta.hot.on('rsc:update', () => location.reload());
import.meta.hot.send('waku:dev-error');
`;
      }
    },
    configureServer(server) {
      const { client, rsc } = server.environments;
      const { root } = server.config;
      const realPrivateDirs = [root, path.resolve(vite?.root ?? '')].flatMap((base) => {
        const osPath = resolveRealPath(path.join(base, privateDir));
        return [path.relative(root, osPath), path.relative(process.cwd(), osPath)];
      });
      const privatePaths = [privateDir, ...realPrivateDirs].map(
        (dir) => joinPath(normalizePath(dir)).replace(/^(\.\.\/)+/, '') + '/',
      );
      let payload: ErrorPayload | undefined;
      rsc!.hot.on('waku:dev-error', (data: { message: string; stack: string }) => {
        const err = {
          message: stripVTControlCharacters(data.message),
          stack: stripVTControlCharacters(data.stack),
        };
        const text = normalizePath(`${err.message}\n${err.stack}`).replaceAll(root + '/', '/');
        const privatePath = privatePaths.find((candidate) =>
          text
            .split(candidate)
            .slice(0, -1)
            .some((before) => !/[\w.-]$/.test(before)),
        );
        payload = {
          type: 'error',
          err: privatePath
            ? { message: `This error names a file in ${privatePath}. See the terminal.`, stack: '' }
            : err,
        };
        client.hot.send(payload);
      });
      client.hot.on('waku:dev-error', (_data, hotClient) => {
        if (payload) {
          hotClient.send(payload);
        }
      });
    },
  };
}
