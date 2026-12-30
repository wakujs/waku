import type { FunctionComponent, ReactNode } from 'react';
import type { ImportGlobFunction } from 'vite/types/importGlob.d.ts';
// Import the public API directly; the server barrel would cycle through fsRouter.
import { createPages } from './create-pages.js';
import type { CreateApi, CreatePage } from './create-pages.js';
import { isIgnoredPath, unescapeUnderscores } from './isomorphic-utils/route-path.js';

type DynamicApi = Extract<Parameters<CreateApi>[0], { render: 'dynamic'; handlers: object }>;

const METHODS: Record<Exclude<keyof DynamicApi['handlers'], 'all'>, true> = {
  GET: true,
  HEAD: true,
  POST: true,
  PUT: true,
  DELETE: true,
  OPTIONS: true,
  PATCH: true,
  QUERY: true,
};

declare global {
  interface ImportMeta {
    glob: ImportGlobFunction;
  }
}

// Resolve `.` and `..` segments as a URL would, keeping the text as written.
const resolveDotSegments = (file: string) => {
  const segments: string[] = [];
  for (const segment of file.split('/')) {
    if (segment === '..') {
      segments.pop();
    } else if (segment && segment !== '.') {
      segments.push(segment);
    }
  }
  return segments.join('/');
};

export function fsRouter(
  /**
   * A mapping from a file path to a route module, e.g.
   *   {
   *     "./pages/_layout.tsx": () => ({ default: ... }),
   *     "./pages/index.tsx": () => ({ default: ... }),
   *     "./pages/foo/index.tsx": () => ...,
   *   }
   * Intended to be created by Vite's import.meta.glob with the pages
   * directory included in the pattern, e.g.
   *   import.meta.glob("./pages/**\/*.{tsx,ts}")
   * Names that start with `_` are reserved for Waku, and unknown ones throw.
   * A leading `__` stands for `_`, e.g. "./pages/__foo.tsx" is `/_foo`.
   */
  modules: { [file: string]: () => Promise<unknown> },
  options?: {
    /**
     * The pages directory name. Must match the directory in the glob
     * pattern, e.g. `"pages"` for `import.meta.glob('./pages/**\/*')`.
     * Glob keys whose first segment doesn't match are ignored.
     * Defaults to `"pages"`.
     */
    pagesDir?: string;
    /** e.g. `"_api"` will detect pages in `src/pages/_api` and strip `_api` from the path. */
    apiDir?: string;
    /** e.g. `"_slices"` will detect slices in `src/pages/_slices`. */
    slicesDir?: string;
    unstable_skipBuild?: (routePath: string) => boolean;
  },
) {
  const {
    pagesDir = 'pages',
    apiDir = '_api',
    slicesDir = '_slices',
    unstable_skipBuild,
  } = options || {};
  return createPages(
    async ({ createPage, createLayout, createRoot, createApi, createSlice }) => {
      const pagesDirPrefix = pagesDir + '/';
      for (const file of Object.keys(modules).sort()) {
        // A file name is route text, which Waku encodes for the URL.
        const srcPath = resolveDotSegments(file);
        if (!srcPath.startsWith(pagesDirPrefix)) {
          continue;
        }
        const pathItems = srcPath
          .slice(pagesDirPrefix.length)
          .replace(/\.\w+$/, '')
          .split('/')
          .filter(Boolean);
        if (isIgnoredPath(pathItems)) {
          continue;
        }
        const mod = (await modules[file]!()) as {
          default: FunctionComponent<{ children: ReactNode }>;
          getConfig?: () => Promise<{
            render?: 'static' | 'dynamic';
            unstable_noSsr?: boolean;
            unstable_getEtag?: (props?: any) => Promise<string | undefined>;
            unstable_searchCodec?: Parameters<CreatePage>[0]['unstable_searchCodec'];
          }>;
          GET?: (req: Request) => Promise<Response>;
        };

        const config = await mod.getConfig?.();
        const isApi = pathItems.at(0) === apiDir;
        const isSlice = pathItems.at(0) === slicesDir;
        const routeItems =
          isApi || isSlice
            ? pathItems.slice(1)
            : ['_layout', 'index', '_root'].includes(pathItems.at(-1)!)
              ? pathItems.slice(0, -1)
              : pathItems;
        const reservedName = routeItems.find((item) => /^_(?!_)/.test(item));
        if (reservedName) {
          // Thrown after the import, because removing a file that was never imported breaks hot updates.
          throw new Error(
            `Invalid name "${reservedName}" in ${srcPath}. Names that start with "_" are reserved; use "_${reservedName}" for a path with "${reservedName}", or move the file out of the pages directory.`,
          );
        }
        const path = '/' + unescapeUnderscores(routeItems.join('/'));
        if (isApi) {
          if (config?.render === 'static') {
            if (Object.keys(mod).length !== 2 || !mod.GET) {
              console.warn(
                `API /${pathItems.join('/')} is invalid. For static API routes, only a single GET handler is supported.`,
              );
            }
            createApi({
              ...config,
              path,
              render: 'static',
              method: 'GET',
              handler: mod.GET!,
              unstable_sourceFile: srcPath,
            });
          } else {
            const validMethods = new Set(Object.keys(METHODS));
            const handlers = Object.fromEntries(
              Object.entries(mod).flatMap(([exportName, handler]) => {
                const isValidExport =
                  exportName === 'getConfig' ||
                  exportName === 'default' ||
                  validMethods.has(exportName);
                if (!isValidExport) {
                  console.warn(
                    `API /${pathItems.join('/')} has an invalid export: ${exportName}. Valid exports are: ${Object.keys(
                      METHODS,
                    ).join(', ')}`,
                  );
                }
                return isValidExport && exportName !== 'getConfig'
                  ? exportName === 'default'
                    ? [['all', handler]]
                    : [[exportName, handler]]
                  : [];
              }),
            );
            createApi({
              path,
              render: 'dynamic',
              handlers,
              unstable_sourceFile: srcPath,
            });
          }
        } else if (isSlice) {
          createSlice({
            component: mod.default,
            render: 'static',
            id: path.slice(1),
            ...config,
            unstable_sourceFile: srcPath,
          } as never); // FIXME avoid as never
        } else if (pathItems.at(-1) === '_layout') {
          createLayout({
            path,
            // frames the dynamic routes under a pruned static layout
            component:
              mod.default ??
              (() => {
                throw new Error('No default export: ' + srcPath);
              }),
            render: 'static',
            ...config,
            unstable_sourceFile: srcPath,
          });
        } else if (pathItems.at(-1) === '_root') {
          createRoot({
            component: mod.default,
            render: 'static',
            ...config,
            unstable_sourceFile: srcPath,
          });
        } else {
          createPage({
            path,
            component: mod.default,
            render: 'static',
            ...config,
            unstable_sourceFile: srcPath,
          } as never); // FIXME avoid as never
        }
      }
      // HACK: to satisfy the return type, unused at runtime
      return null as never;
    },
    unstable_skipBuild ? { unstable_skipBuild } : undefined,
  );
}
