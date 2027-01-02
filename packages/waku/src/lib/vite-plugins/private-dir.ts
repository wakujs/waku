import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { normalizePath } from 'vite';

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

const escapeGlob = (filePath: string) => filePath.replace(/[()[\]{}*?|!+@"\\]/g, '\\$&');

const resolveRealPath = (osPath: string) => {
  try {
    return fs.realpathSync.native(osPath);
  } catch {
    return osPath;
  }
};

export function privateDirPlugin({ privateDir }: { privateDir: string }): Plugin {
  if (path.isAbsolute(privateDir)) {
    throw new Error('privateDir must be relative to the project root');
  }
  let privatePaths: string[];
  const isPrivate = (filePath: string) => {
    const realPath = normalizePath(resolveRealPath(filePath));
    return privatePaths.some(
      (privatePath) => filePath.startsWith(privatePath) || realPath.startsWith(privatePath),
    );
  };
  return {
    name: 'waku:vite-plugins:private-dir',
    enforce: 'pre',
    config: {
      order: 'post',
      handler(viteConfig) {
        const root = path.resolve(viteConfig.root ?? '');
        const osPaths = [root, resolveRealPath(root)].map((base) => path.resolve(base, privateDir));
        // Requests can name the configured path, and Vite uses real paths
        privatePaths = [...osPaths, ...osPaths.map(resolveRealPath)].map(
          (osPath) => normalizePath(osPath) + '/',
        );
        return {
          server: {
            fs: {
              deny: [
                ...(viteConfig.server?.fs?.deny ? [] : VITE_DEFAULT_FS_DENY),
                ...privatePaths.map((privatePath) => escapeGlob(privatePath) + '**'),
              ],
            },
          },
          worker: {
            plugins: () => [privateDirPlugin({ privateDir })],
          },
        };
      },
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        // @vitejs/plugin-rsc throws on a target it can't parse, which stops the dev server
        if (!URL.canParse(req.url ?? '', 'http://localhost')) {
          res.statusCode = 400;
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
      const filePaths = [id.replace(/\?.*/s, ''), id.replace(/[?#].*/s, '')];
      if (filePaths.some(isPrivate)) {
        throw new Error('Load private directory in client side is not allowed');
      }
    },
    async hotUpdate(ctx) {
      if (this.environment.name === 'rsc' && isPrivate(ctx.file)) {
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
