import { use, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useElementsPromise_UNSTABLE as useElementsPromise } from 'waku/minimal/client';
import type { RouteProps } from '../isomorphic-utils/route-path.js';
import { getRouteFromElements } from '../isomorphic-utils/router-protocol.js';
import { createRscParams } from './caches.js';

/**
 * Initial route for a browser binding. It is the route in the initial elements
 * when its path differs from `proposed.path`, as for a custom 404, and
 * `proposed` otherwise. Later changes to `proposed` are ignored.
 *
 * `hash` is empty until hydration, then the one in the address bar, or the
 * initial `proposed.hash` when there is none. An in-memory host should not use
 * this hook.
 */
export function useInitialRoute(proposed: RouteProps): RouteProps {
  const elementsPromise = useElementsPromise();
  const elements = use(elementsPromise);
  const routeFromElements = getRouteFromElements(elements);
  const resolvedRoute =
    routeFromElements && routeFromElements.path !== proposed.path
      ? { ...routeFromElements, hash: proposed.hash }
      : proposed;
  const initialHashRef = useRef(resolvedRoute.hash);
  const [initialRoute] = useState(() => ({ ...resolvedRoute, hash: '' }));
  // starts empty so hydration matches the server, then the effect fills it
  const [restoredHash, setRestoredHash] = useState('');
  useEffect(() => {
    setRestoredHash(window.location.hash || initialHashRef.current);
  }, []);
  return useMemo(() => ({ ...initialRoute, hash: restoredHash }), [initialRoute, restoredHash]);
}

// A suspended mount has no cleanup, so keep this aligned with Minimal's cache.
const INITIAL_RSC_PARAMS_LIMIT = 32;
const initialRscParamsCache = new Map<string, URLSearchParams>();

const createInitialRscParams = (rscPath: string, query: string): URLSearchParams => {
  const key = JSON.stringify([rscPath, query]);
  const cached = initialRscParamsCache.get(key);
  if (cached) {
    initialRscParamsCache.delete(key);
    initialRscParamsCache.set(key, cached);
    return cached;
  }
  const rscParams = createRscParams(query);
  if (initialRscParamsCache.size === INITIAL_RSC_PARAMS_LIMIT) {
    const oldest = initialRscParamsCache.keys().next().value;
    if (oldest !== undefined) {
      initialRscParamsCache.delete(oldest);
    }
  }
  initialRscParamsCache.set(key, rscParams);
  return rscParams;
};

const releaseInitialRscParams = (rscParams: URLSearchParams) => {
  for (const [key, cached] of initialRscParamsCache) {
    if (cached === rscParams) {
      initialRscParamsCache.delete(key);
      return;
    }
  }
};

/**
 * Initial RSC params for one Root mount. Pass the result to `Root_UNSTABLE`.
 * The same `rscPath` and `query` reuse one object until this mount commits. A
 * suspended mount has no cleanup.
 */
export function useInitialRscParams(rscPath: string, query: string): URLSearchParams {
  const [initialRscParams] = useState(() => createInitialRscParams(rscPath, query));
  useLayoutEffect(() => {
    releaseInitialRscParams(initialRscParams);
  }, [initialRscParams]);
  return initialRscParams;
}
