import type {
  Unstable_ElementSource as ElementSource,
  Unstable_HandleBuild as HandleBuild,
} from 'waku/minimal/server';
import { INTERNAL_ServerRouter } from '../client.js';
import { decodeFileName } from '../isomorphic-utils/path-spec.js';
import {
  hasDotSegment,
  pathnameToRoutePath,
} from '../isomorphic-utils/route-path.js';
import {
  INTENT_ID,
  encodeRoutePath,
  encodeSliceId,
  getRouteSlotId,
  isSliceSlotId,
} from '../isomorphic-utils/router-protocol.js';
import { ROUTER_METADATA } from './build-metadata.js';
import { getRouterPrefetchCode } from './client-code.js';
import { createElementCache, getElementCacheId } from './element-cache.js';
import { validateRouteElementIds } from './route-entries.js';
import type {
  Resolve,
  RouterDefinition,
  StaticRouterDefinition,
  createRouteEntries,
} from './route-entries.js';

const warnLostStaticResponseMetadata = (
  routePath: string,
  fileName: string,
  response: Response,
) => {
  const lost: string[] = [];
  if (response.status !== 200) {
    lost.push(`status ${response.status}`);
  }
  const contentType = response.headers.get('content-type');
  const baseName = fileName.slice(fileName.lastIndexOf('/') + 1);
  const dotIndex = baseName.lastIndexOf('.');
  if (contentType && (dotIndex <= 0 || dotIndex === baseName.length - 1)) {
    lost.push(`Content-Type ${contentType} on a path without a file extension`);
  }
  if (lost.length) {
    const extensionFix =
      response.status === 200
        ? ', or give its path a file extension if the content type inferred from it is enough'
        : '';
    console.warn(
      `[waku] Static API route ${routePath} returns ${lost.join(' and ')}, but its static file keeps only the body. Serve it dynamically instead (render: 'dynamic', or leave it out of getBuildPaths in a custom router)${extensionFix}.`,
    );
  }
};

export type BuildPath =
  | string
  | {
      pathname: string;
      routerDefinition?:
        | RouterDefinition
        | ((req: Request) => Promise<Response>);
      prerender?: boolean;
      prefetchRegExp?: string;
    };

export type BuildElementId = string | { id: string; source: ElementSource };

const createTaskRunner = (limit: number) => {
  let running = 0;
  const waiting: (() => void)[] = [];
  const tasks: Promise<void>[] = [];
  const scheduleTask = async (task: () => Promise<void>) => {
    while (running >= limit) {
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    running++;
    try {
      await task();
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
  return {
    runTask: (task: () => Promise<void>) => {
      tasks.push(scheduleTask(task));
    },
    waitForTasks: () => Promise.all(tasks),
  };
};

export function createBuildHandler({
  resolve,
  getBuildPaths,
  getBuildElementIds,
  routeEntries,
  runHandled,
}: {
  resolve: Resolve;
  getBuildPaths: (() => Promise<Iterable<BuildPath>>) | undefined;
  getBuildElementIds: (() => Promise<Iterable<BuildElementId>>) | undefined;
  routeEntries: ReturnType<typeof createRouteEntries>;
  runHandled: <T>(req: Request, fn: () => Promise<T>) => Promise<T>;
}): HandleBuild {
  return async (utils) => {
    const cachedElements: Record<string, string> = {};
    const cache = createElementCache((id, entry) => {
      cachedElements[id] = entry;
    });
    const moduleIdsByPrefetchRegExp: Record<string, string[]> = {};
    const staticRouterDefinitionByRoutePath: Record<
      string,
      StaticRouterDefinition
    > = {};
    const staticElementIds: string[] = [];
    const staticHandlerRoutePaths: string[] = [];
    const htmlTasks: ((prefetchCode: string) => Promise<void>)[] = [];
    const { runTask, waitForTasks } = createTaskRunner(500);

    const buildTargets = Array.from(
      (await getBuildPaths?.()) || [],
      (target) => {
        const pathname = typeof target === 'string' ? target : target.pathname;
        if (
          !pathname.startsWith('/') ||
          pathname.includes('//') ||
          /[?#\\]|\p{Cc}/u.test(pathname) ||
          hasDotSegment(pathname)
        ) {
          throw new Error('Build path must be a pathname: ' + pathname);
        }
        const url = new URL('http://localhost:3000');
        url.pathname = pathname;
        url.pathname = pathnameToRoutePath(url.pathname);
        return { url, target: typeof target === 'string' ? undefined : target };
      },
    );
    const claimedFileNames = new Set<string>();
    const claimedFileNameByFolded = new Map<string, string>();
    const claimFiles = (routePath: string, fileNames: string[]) => {
      let similarFileName: string | undefined;
      for (const fileName of fileNames) {
        // file names resolve against the public directory either way
        const name = fileName.replace(/^\/+/, '');
        if (claimedFileNames.has(name)) {
          throw new Error('Duplicated build path: ' + routePath);
        }
        claimedFileNames.add(name);
        // macOS and Windows file names ignore case, and macOS also normalization
        const folded = name.normalize().toLowerCase();
        similarFileName ??= claimedFileNameByFolded.get(folded);
        if (!claimedFileNameByFolded.has(folded)) {
          claimedFileNameByFolded.set(folded, name);
        }
      }
      if (similarFileName !== undefined) {
        console.warn(
          `Build path ${routePath} writes a file that differs from ${similarFileName} only in letter case or Unicode normalization, so the default file system on macOS, or on Windows for letter case, keeps only one of them.`,
        );
      }
    };
    for (const { url, target } of buildTargets) {
      const routePath = url.pathname;
      const req = new Request(url);
      runTask(() =>
        runHandled(req, async () => {
          const resolved =
            target?.routerDefinition ?? (await resolve(routePath, ''));
          if (!resolved) {
            throw new Error('Build path did not resolve: ' + routePath);
          }
          if (typeof resolved === 'function') {
            const fileName = decodeFileName(routePath);
            claimFiles(routePath, [fileName]);
            const response = await resolved(req);
            warnLostStaticResponseMetadata(routePath, fileName, response);
            try {
              await utils.generateFile(fileName, response.body || '');
            } catch (error) {
              if (
                error instanceof Error &&
                'code' in error &&
                error.code === 'EEXIST'
              ) {
                throw new Error(
                  `the API route ${routePath} faced file-system conflicts when writing static responses, this often happens because of empty segments in "staticPaths".`,
                  { cause: error },
                );
              }
              throw error;
            }
            staticHandlerRoutePaths.push(routePath);
            return;
          }
          validateRouteElementIds(resolved.elements);
          const prerender =
            target?.prerender !== false &&
            Object.values(resolved.elements).every(
              (source) => source.immutable,
            );
          if (!prerender) {
            await Promise.all(
              Object.entries(resolved.elements).map(async ([id, source]) => {
                if (source.immutable) {
                  const slotId =
                    id === 'route' ? getRouteSlotId(routePath) : id;
                  const cacheId = getElementCacheId(slotId, source);
                  if (!cache.has(cacheId)) {
                    await cache.set(cacheId, source.render);
                  }
                }
              }),
            );
            return;
          }
          const rscPath = encodeRoutePath(routePath);
          const fileName = decodeFileName(routePath);
          // an adapter names the file after the decoded path, the one static
          // file servers look up
          const rscFileName = utils.rscPathToFileName(
            decodeURIComponent(rscPath),
          );
          const htmlPath =
            routePath === '/404' ? '404.html' : fileName + '/index.html';
          claimFiles(routePath, [fileName, htmlPath, rscFileName]);
          // only a prerendered route takes over the runtime `resolve`, as its
          // emitted files would on a static host
          staticRouterDefinitionByRoutePath[routePath] = {
            elements: Object.fromEntries(
              Object.entries(resolved.elements).map(([id, { cacheKey }]) => [
                id,
                cacheKey === undefined ? {} : { cacheKey },
              ]),
            ),
            ...(resolved.noSsr && { noSsr: true }),
          };
          const entries = await routeEntries.getEntriesForRoute(
            rscPath,
            undefined,
            {},
            cache,
            resolved,
            true,
          );
          if (!entries) {
            return;
          }
          const moduleIds = new Set<string>();
          const stream = await utils.renderRsc(
            { ...entries.elements, [INTENT_ID]: null },
            {
              etags: entries.etags,
              unstable_clientModuleCallback: (ids) =>
                ids.forEach((id) => moduleIds.add(id)),
            },
          );
          if (resolved.noSsr) {
            await utils.generateFile(rscFileName, stream);
            await utils.generateDefaultHtml(htmlPath);
          } else {
            const [payload, htmlPayload] = stream.tee();
            await utils.generateFile(rscFileName, payload);
            htmlTasks.push((prefetchCode) =>
              runHandled(req, async () => {
                const response = await utils.renderHtml(
                  htmlPayload,
                  <INTERNAL_ServerRouter
                    route={{ path: routePath, query: '', hash: '' }}
                  />,
                  {
                    unstable_extraScriptContent: prefetchCode,
                  },
                );
                await utils.generateFile(htmlPath, response.body || '');
              }),
            );
          }
          moduleIdsByPrefetchRegExp[
            target?.prefetchRegExp ??
              '^' + routePath.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') + '$'
          ] = [...moduleIds];
        }),
      );
    }
    await waitForTasks();
    const buildElements = new Map(
      Array.from((await getBuildElementIds?.()) || [], (target) =>
        typeof target === 'string'
          ? ([target, undefined] as const)
          : ([target.id, target.source] as const),
      ),
    );
    for (const [id, source] of buildElements) {
      runTask(async () => {
        if (!isSliceSlotId(id)) {
          throw new Error('Unsupported build element ID: ' + id);
        }
        const rscPath = encodeSliceId(id.slice('slice:'.length));
        const sliceFileName = utils.rscPathToFileName(
          decodeURIComponent(rscPath),
        );
        claimFiles(id, [sliceFileName]);
        const req = new Request(
          new URL(sliceFileName, 'http://localhost:3000'),
        );
        return runHandled(req, async () => {
          const entries = await routeEntries.getEntriesForElement(
            id,
            cache,
            source,
          );
          if (!entries) {
            throw new Error('Build element did not resolve: ' + id);
          }
          if (entries.etags[id] !== 1) {
            throw new Error('Build element must be immutable: ' + id);
          }
          const stream = await utils.renderRsc(entries.elements, {
            etags: entries.etags,
          });
          await utils.generateFile(sliceFileName, stream);
          staticElementIds.push(id);
        });
      });
    }
    if (htmlTasks.length) {
      const prefetchCode = getRouterPrefetchCode(moduleIdsByPrefetchRegExp);
      htmlTasks.forEach((task) => runTask(() => task(prefetchCode)));
    }
    await waitForTasks();
    await utils.saveBuildMetadata(
      ROUTER_METADATA.cachedElements,
      JSON.stringify(cachedElements),
    );
    await utils.saveBuildMetadata(
      ROUTER_METADATA.moduleIdsByPrefetchRegExp,
      JSON.stringify(moduleIdsByPrefetchRegExp),
    );
    await utils.saveBuildMetadata(
      ROUTER_METADATA.staticRouterDefinitionByRoutePath,
      JSON.stringify(staticRouterDefinitionByRoutePath),
    );
    await utils.saveBuildMetadata(
      ROUTER_METADATA.staticElementIds,
      JSON.stringify(staticElementIds),
    );
    await utils.saveBuildMetadata(
      ROUTER_METADATA.staticHandlerRoutePaths,
      JSON.stringify(staticHandlerRoutePaths),
    );
  };
}
