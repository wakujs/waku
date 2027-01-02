import { stripVTControlCharacters } from 'node:util';
import type { ErrorPayload, Plugin } from 'vite';
import { normalizePath } from 'vite';
import { joinPath } from '../utils-isomorphic/path.js';

export function devErrorPlugin({ privateDir }: { privateDir: string }): Plugin {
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
      const privatePath = joinPath(normalizePath(privateDir)).replace(/^(\.\.\/)+/, '') + '/';
      let payload: ErrorPayload | undefined;
      rsc!.hot.on('waku:dev-error', (data: { message: string; stack: string }) => {
        const err = {
          message: stripVTControlCharacters(data.message),
          stack: stripVTControlCharacters(data.stack),
        };
        const text = normalizePath(`${err.message}\n${err.stack}`).replaceAll(root + '/', '/');
        const isPrivate = text
          .split(privatePath)
          .slice(0, -1)
          .some((before) => !/[\w.-]$/.test(before));
        payload = {
          type: 'error',
          err: isPrivate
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
