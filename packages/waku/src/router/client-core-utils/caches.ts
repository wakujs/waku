import {
  unstable_isImmutableElement as isImmutableElement,
  useFetchRsc_UNSTABLE as useFetchRsc,
} from 'waku/minimal/client';
import type { RouteProps } from '../isomorphic-utils/route-path.js';
import {
  encodeRequestedRoutePath,
  getRouteFromElements,
  getRouteSlotId,
  isStaticFromElements,
} from '../isomorphic-utils/router-protocol.js';
import { load } from './load.js';
import type { LoadOptions, LoadOutcome } from './load.js';
import {
  type PrefetchEntry,
  type PrefetchOptions,
  createPrefetchManager,
} from './prefetch-cache.js';
import { createSliceCache } from './slice-cache.js';

type Elements = Readonly<Record<string | symbol, unknown>>;

type RouteIntentObserver = (
  signal: AbortSignal | undefined,
) => (elements: Elements) => Elements;

type CachedLoadOptions = LoadOptions & {
  /** `false` reuses the initial attempt without fetching. */
  refetch?: boolean;
  /** Supplies the first attempt's response; follows use normal fetching. */
  adopt?: Promise<Elements>;
  /** Retained elements used for etags and static-route reuse. */
  base: Elements;
};

export type FetchRsc = ReturnType<typeof useFetchRsc>;

export type { PrefetchOptions } from './prefetch-cache.js';

export type PrefetchHandle = Pick<PrefetchEntry, 'promise'>;

export function createRscParams(query: string): URLSearchParams {
  return new URLSearchParams({ query });
}

const createRouterCache = (fetchRsc: FetchRsc) => {
  let intentObserver: RouteIntentObserver | undefined;
  const captureRouteIntentScope = (signal?: AbortSignal) =>
    intentObserver?.(signal);
  const fetchRouteElements: FetchRsc = async (...args) => {
    const [, , options] = args;
    const applyIntent = captureRouteIntentScope(options?.signal);
    const elements = await fetchRsc(...args);
    return applyIntent?.(elements) ?? elements;
  };
  const manager = createPrefetchManager();
  const staticRoutePaths = new Set<string>();
  let pendingCalls = 0;

  const isOwnStaticResponse = (rscPath: string, elements: Elements) => {
    const route = getRouteFromElements(elements);
    return (
      !!route &&
      isStaticFromElements(elements) &&
      encodeRequestedRoutePath(route.path) === rscPath
    );
  };

  const getReusablePrefetch = (
    route: Pick<RouteProps, 'path' | 'query'>,
  ): PrefetchEntry | undefined => {
    const entry = manager.get(
      encodeRequestedRoutePath(route.path),
      route.query,
    );
    return pendingCalls &&
      !(entry?.resolved && isOwnStaticResponse(entry.rscPath, entry.resolved))
      ? undefined
      : entry;
  };

  const getPrefetchedElements = (route: RouteProps): Elements | undefined =>
    manager.getElements(encodeRequestedRoutePath(route.path));

  const canReuseStaticRoute = (route: RouteProps, elements: Elements) =>
    staticRoutePaths.has(route.path) && getRouteSlotId(route.path) in elements;

  const learnStaticFromElements = (elements: Elements): void => {
    const route = getRouteFromElements(elements);
    if (route && isStaticFromElements(elements)) {
      staticRoutePaths.add(route.path);
    }
  };

  return {
    fetchRsc: fetchRouteElements,
    slices: createSliceCache(fetchRouteElements),
    captureRouteIntentScope,
    connectRouteIntentObserver(observer: RouteIntentObserver) {
      intentObserver = observer;
      return () => {
        if (intentObserver === observer) {
          intentObserver = undefined;
        }
      };
    },
    prefetchRoute: (route: RouteProps, options?: PrefetchOptions): void => {
      const rscPath = encodeRequestedRoutePath(route.path);
      manager.prefetch(
        rscPath,
        route.query,
        (base) =>
          fetchRouteElements(
            rscPath,
            createRscParams(route.query),
            base ? { unstable_base: base } : {},
          ),
        options,
      );
    },
    hasCachedShell: (
      route: RouteProps,
      currentElements: Record<string, unknown>,
    ): boolean => {
      const slotId = getRouteSlotId(route.path);
      const prefetched = getPrefetchedElements(route);
      return (
        isImmutableElement(currentElements, slotId) ||
        !!(prefetched && isImmutableElement(prefetched, slotId))
      );
    },
    getPrefetchedElements,
    getPrefetch: (route: RouteProps): PrefetchHandle | undefined =>
      getReusablePrefetch(route),
    canReuseStaticRoute,
    /**
     * Loads an optional initial response before static reuse, prefetch, or the
     * network, using `unstable_load`'s follow and cancellation rules.
     * Network results are response patches; cached prefetches return stored
     * maps. Combine patches with the retained base when reading a full snapshot.
     * Cached synchronous commits belong to the binding.
     */
    load: async (
      requested: RouteProps,
      opts: CachedLoadOptions,
    ): Promise<LoadOutcome> => {
      const initialFollows = opts.follows ?? 0;
      return load(
        async (attempt, signal) => {
          const first = attempt.follows === initialFollows;
          if (
            !(first && opts.adopt !== undefined) &&
            (canReuseStaticRoute(attempt.route, opts.base) ||
              (first && opts.refetch === false))
          ) {
            return;
          }
          const pending =
            first && opts.adopt !== undefined
              ? opts.adopt
              : getReusablePrefetch(attempt.route)?.promise;
          return await (pending ??
            fetchRouteElements(
              encodeRequestedRoutePath(attempt.route.path),
              createRscParams(attempt.route.query),
              { signal, unstable_base: opts.base },
            ));
        },
        requested,
        opts,
      );
    },
    learnStaticFromElements,
    /**
     * Keeps a navigation from reusing prefetched responses while `call` is
     * pending and drops them when it settles, except a static route's own.
     * What they taught about each route stays, as an etag base and for
     * immutable slots. Returns `call`.
     */
    expirePrefetchesDuring: <T>(call: Promise<T>): Promise<T> => {
      pendingCalls++;
      const settle = () => {
        pendingCalls--;
        manager.expire(isOwnStaticResponse);
      };
      call.then(settle, settle);
      return call;
    },
    clearCaches: (): void => {
      manager.clear();
      staticRoutePaths.clear();
    },
  };
};

export type RouterCache = ReturnType<typeof createRouterCache>;

const routerCaches = new WeakMap<FetchRsc, RouterCache>();

const getRouterCache = (fetchRsc: FetchRsc): RouterCache => {
  let cache = routerCaches.get(fetchRsc);
  if (!cache) {
    cache = createRouterCache(fetchRsc);
    routerCaches.set(fetchRsc, cache);
  }
  return cache;
};
export const getRouterCacheForTest = getRouterCache;

/**
 * Returns the Router cache of the enclosing Root. Outside a Root every caller
 * shares one cache, as they share one fetch.
 */
export function useRouterCache(): RouterCache {
  return getRouterCache(useFetchRsc());
}
