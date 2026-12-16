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

const resolveRealPath = (filePath: string) => {
  try {
    return normalizePath(fs.realpathSync.native(filePath));
  } catch {
    return filePath;
  }
};

// Vite may resolve symlinks in the root and in module ids, so privateDir is checked in every form
const resolvePrivateDirPaths = (root: string, privateDir: string) => [
  ...new Set([
    joinPath(root, privateDir),
    joinPath(resolveRealPath(root), privateDir),
    resolveRealPath(joinPath(root, privateDir)),
  ]),
];

export function privateDirPlugin({
  privateDir,
}: {
  privateDir: string;
}): Plugin {
  if (path.isAbsolute(privateDir)) {
    throw new Error('privateDir must be relative to the project root');
  }
  let privateDirPaths: string[];
  // Matches case-insensitively, as Vite's server.fs.deny does
  const isPrivate = (filePath: string) =>
    privateDirPaths.some((dir) =>
      filePath.toLowerCase().startsWith(dir.toLowerCase() + '/'),
    );
  return {
    name: 'waku:vite-plugins:private-dir',
    enforce: 'pre',
    config: {
      order: 'post',
      handler(viteConfig) {
        const root = normalizePath(
          viteConfig.root ? path.resolve(viteConfig.root) : process.cwd(),
        );
        // Collected before Vite resolves symlinks in the root
        privateDirPaths = resolvePrivateDirPaths(root, privateDir);
        return {
          server: {
            fs: {
              deny: [
                ...(viteConfig.server?.fs?.deny ? [] : VITE_DEFAULT_FS_DENY),
                ...privateDirPaths.map((dir) => escapeGlob(dir) + '/**'),
              ],
            },
          },
        };
      },
    },
    configResolved(viteConfig) {
      // A later config hook may have changed the root
      privateDirPaths = [
        ...new Set([
          ...privateDirPaths,
          ...resolvePrivateDirPaths(viteConfig.root, privateDir),
        ]),
      ];
    },
    configureServer(server) {
      // @vitejs/plugin-rsc answers this with the module's source
      server.middlewares.use((req, res, next) => {
        const url = URL.parse(req.url ?? '', 'http://localhost');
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
