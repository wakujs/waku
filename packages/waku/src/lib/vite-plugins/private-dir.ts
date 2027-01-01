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

const GLOB_SYMBOLS_RE = /(?<!\\)([()[\]{}*?|]|^!|[!+@](?=\()|\\(?![()[\]{}!*+?@|]))/g;

const escapeGlob = (filePath: string) => filePath.replace(GLOB_SYMBOLS_RE, '\\$&');

const FILE_PREFIX_END_RE = /\/|$/g;
const MODULE_PREFIX_END_RE = /[/?#]|$/g;

export function resolveRealPath(osPath: string) {
  try {
    return fs.realpathSync.native(osPath);
  } catch {
    return osPath;
  }
}

export function privateDirPlugin({ privateDir }: { privateDir: string }): Plugin {
  if (path.isAbsolute(privateDir)) {
    throw new Error('privateDir must be relative to the project root');
  }
  // Vite uses real paths, but a `/@fs/` request can also name the configured one
  const resolvePrivatePaths = (root: string) => {
    const osPaths = [root, resolveRealPath(root)].flatMap((base) => {
      const osPath = path.join(base, privateDir);
      return [osPath, resolveRealPath(osPath)];
    });
    return [...new Set(osPaths.map((osPath) => joinPath(normalizePath(osPath)) + '/'))];
  };
  let privatePaths: string[];
  const isPrivate = (id: string, prefixEndRe: RegExp) => {
    const prefixEnds = path.isAbsolute(id) ? [...id.matchAll(prefixEndRe)] : [];
    const realPaths = prefixEnds.flatMap(({ 0: separator, index }) => {
      try {
        const realPath = normalizePath(fs.realpathSync.native(id.slice(0, index)));
        return separator === '/' ? realPath + '/' : realPath;
      } catch {
        return [];
      }
    });
    return [id, ...realPaths].some((prefix) =>
      privatePaths.some((privatePath) => prefix.startsWith(privatePath)),
    );
  };
  return {
    name: 'waku:vite-plugins:private-dir',
    enforce: 'pre',
    config: {
      order: 'post',
      handler(viteConfig) {
        privatePaths = resolvePrivatePaths(path.resolve(viteConfig.root ?? ''));
        return {
          server: {
            fs: {
              deny: [
                ...(viteConfig.server?.fs?.deny ? [] : VITE_DEFAULT_FS_DENY),
                ...privatePaths.map((privatePath) => escapeGlob(privatePath) + '**'),
              ],
            },
          },
        };
      },
    },
    configResolved(viteConfig) {
      privatePaths.push(...resolvePrivatePaths(viteConfig.root));
      // `server.fs.deny` takes only globs, which can't match a path through another symbolic link
      const config = viteConfig as typeof viteConfig & {
        fsDenyGlob: (filePath: string) => boolean;
      };
      const { fsDenyGlob } = config;
      config.fsDenyGlob = (filePath) =>
        fsDenyGlob(filePath) || isPrivate(filePath, FILE_PREFIX_END_RE);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = URL.parse(req.url ?? '', 'http://localhost');
        if (!url) {
          res.statusCode = 400;
          res.end();
          return;
        }
        const filename = url.searchParams.get('filename') ?? '';
        // @vitejs/plugin-rsc answers this with the module's source
        if (
          url.pathname === '/__vite_rsc_findSourceMapURL' &&
          server.environments.rsc!.moduleGraph.getModuleById(filename) &&
          isPrivate(filename, MODULE_PREFIX_END_RE)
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
      if (isPrivate(id, MODULE_PREFIX_END_RE)) {
        throw new Error('Load private directory in client side is not allowed');
      }
    },
    async hotUpdate(ctx) {
      if (this.environment.name === 'rsc' && isPrivate(ctx.file, FILE_PREFIX_END_RE)) {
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
