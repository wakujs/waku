import path from 'node:path';
import type { Plugin } from 'vite';
import { normalizePath } from 'vite';
import { joinPath } from '../utils-isomorphic/path.js';

// Vite drops its default `server.fs.deny` entries when a plugin supplies any
const VITE_DEFAULT_FS_DENY = [
  '.env',
  '.env.*',
  '*.{crt,pem,key,p12,pfx,cer,der}',
  '.npmrc',
  '.yarnrc.yml',
  '**/.git/**',
];
export const VITE_DEFAULT_FS_DENY_FOR_TEST = VITE_DEFAULT_FS_DENY;

const GLOB_SYMBOLS_RE =
  /(?<!\\)([()[\]{}*?|]|^!|[!+@](?=\()|\\(?![()[\]{}!*+?@|]))/g;

const escapeGlob = (filePath: string) =>
  filePath.replace(GLOB_SYMBOLS_RE, '\\$&');

export function privateDirPlugin({
  privateDir,
}: {
  privateDir: string;
}): Plugin {
  if (path.isAbsolute(privateDir)) {
    throw new Error('privateDir must be relative to the project root');
  }
  let privatePath: string;
  return {
    name: 'waku:vite-plugins:private-dir',
    enforce: 'pre',
    config: {
      order: 'post',
      handler(viteConfig) {
        const root = normalizePath(
          viteConfig.root ? path.resolve(viteConfig.root) : process.cwd(),
        );
        return {
          server: {
            fs: {
              deny: [
                ...(viteConfig.server?.fs?.deny ? [] : VITE_DEFAULT_FS_DENY),
                escapeGlob(joinPath(root, privateDir)) + '/**',
              ],
            },
          },
        };
      },
    },
    configResolved(viteConfig) {
      privatePath = joinPath(viteConfig.root, privateDir) + '/';
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = URL.parse(req.url ?? '', 'http://localhost');
        if (!url) {
          res.statusCode = 400;
          res.end();
          return;
        }
        // @vitejs/plugin-rsc answers this with the module's source
        if (
          url.pathname === '/__vite_rsc_findSourceMapURL' &&
          url.searchParams.get('filename')?.startsWith(privatePath)
        ) {
          res.statusCode = 403;
          res.end();
          return;
        }
        next();
      });
    },
    load(id) {
      if (this.environment.name === 'rsc') {
        return;
      }
      if (id.startsWith(privatePath)) {
        throw new Error('Load private directory in client side is not allowed');
      }
    },
    async hotUpdate(ctx) {
      if (this.environment.name === 'rsc' && ctx.file.startsWith(privatePath)) {
        // @vitejs/plugin-rsc sends a failed transform's source to the browser
        for (const mod of ctx.modules) {
          if (mod.type === 'js') {
            await this.environment.transformRequest(mod.url);
          }
        }
        ctx.server.environments.client.hot.send({
          type: 'custom',
          event: 'rsc:update',
          data: {
            type: 'waku:private',
            file: ctx.file,
          },
        });
      }
    },
  };
}
