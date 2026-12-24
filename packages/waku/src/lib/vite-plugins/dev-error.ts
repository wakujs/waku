import type { ErrorPayload, Plugin } from 'vite';
import { normalizePath } from 'vite';
import { joinPath } from '../utils-isomorphic/path.js';

export function devErrorPlugin({ privateDir }: { privateDir: string }): Plugin {
  return {
    name: 'waku:vite-plugins:dev-error',
    apply: 'serve',
    configureServer(server) {
      const { client, rsc } = server.environments;
      const { root } = server.config;
      const privatePath = joinPath(privateDir).replace(/^(\.\.\/)+/, '') + '/';
      let payload: ErrorPayload | undefined;
      rsc!.hot.on('waku:dev-error', (err: { message: string; stack: string }) => {
        const text = normalizePath(err.message + err.stack).replaceAll(root + '/', '');
        payload = {
          type: 'error',
          err: text.includes(privatePath)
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
