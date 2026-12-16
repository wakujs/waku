import fs from 'node:fs';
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

const resolveRealPath = (file: string) =>
  fs.existsSync(file) ? normalizePath(fs.realpathSync(file)) : file;

// Vite resolves symlinks in module ids, so a symlinked privateDir is also checked at its target
const resolvePrivateDirPaths = (root: string, privateDir: string) => {
  const dir = joinPath(root, privateDir);
  const realDir = resolveRealPath(dir);
  return realDir === dir ? [dir] : [dir, realDir];
};

export function privateDirPlugin({
  privateDir,
}: {
  privateDir: string;
}): Plugin {
  if (path.isAbsolute(privateDir)) {
    throw new Error('privateDir must be relative to the project root');
  }
  let privatePaths: string[];
  const isPrivate = (file: string) =>
    privatePaths.some((privatePath) => file.startsWith(privatePath));
  return {
    name: 'waku:vite-plugins:private-dir',
    enforce: 'pre',
    config: {
      order: 'post',
      handler(viteConfig) {
        const root = normalizePath(
          viteConfig.root ? path.resolve(viteConfig.root) : process.cwd(),
        );
        // Vite resolves symlinks in the root after this hook
        const resolvedRoot = viteConfig.resolve?.preserveSymlinks
          ? root
          : resolveRealPath(root);
        return {
          server: {
            fs: {
              deny: [
                ...(viteConfig.server?.fs?.deny ? [] : VITE_DEFAULT_FS_DENY),
                ...resolvePrivateDirPaths(resolvedRoot, privateDir).map(
                  (dir) => escapeGlob(dir) + '/**',
                ),
              ],
            },
          },
        };
      },
    },
    configResolved(viteConfig) {
      privatePaths = resolvePrivateDirPaths(viteConfig.root, privateDir).map(
        (dir) => dir + '/',
      );
    },
    configureServer(server) {
      // @vitejs/plugin-rsc answers this with the module's source
      server.middlewares.use((req, res, next) => {
        const url = URL.parse(req.url!, 'http://localhost');
        const filename = url?.searchParams.get('filename');
        if (
          url?.pathname === '/__vite_rsc_findSourceMapURL' &&
          filename &&
          isPrivate(filename)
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
      if (isPrivate(id)) {
        throw new Error('Load private directory in client side is not allowed');
      }
    },
    hotUpdate(ctx) {
      if (this.environment.name === 'rsc' && isPrivate(ctx.file)) {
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
