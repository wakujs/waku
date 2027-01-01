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
  const isPrivate = (filePath: string) => {
    const isInPrivateDir = (prefix: string) =>
      privatePaths.some((privatePath) => prefix.startsWith(privatePath));
    if (isInPrivateDir(filePath)) {
      return true;
    }
    if (!path.isAbsolute(filePath)) {
      return false;
    }
    const realPathByPath = new Map<string, string>();
    let realPath = path.parse(filePath).root;
    for (const segment of filePath.slice(realPath.length).split(/(?<=\/)/)) {
      const segmentPath = realPath + segment;
      try {
        realPath =
          realPathByPath.get(segmentPath) ??
          fs.realpathSync.native(segmentPath) + (segment.endsWith('/') ? '/' : '');
      } catch {
        return false;
      }
      realPathByPath.set(segmentPath, realPath);
      if (isInPrivateDir(normalizePath(realPath))) {
        return true;
      }
    }
    return false;
  };
  const isPrivateModule = (id: string) =>
    [...new Set([id, id.replace(/\?.*/s, ''), id.replace(/[?#].*/s, '')])].some(isPrivate);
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
      config.fsDenyGlob = (filePath) => fsDenyGlob(filePath) || isPrivate(filePath);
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
          isPrivateModule(
            server.environments.rsc?.moduleGraph.getModuleById(filename)?.id ?? filename,
          )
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
      if (isPrivateModule(id)) {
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
