import {
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  unstable_combineElements as combineElements,
  unstable_shouldReloadForBuildIdMismatch as shouldReloadForBuildIdMismatch,
  useMergeElements_UNSTABLE as useMergeElements,
  useRegisterRscReloadListener_UNSTABLE as useRegisterRscReloadListener,
} from 'waku/minimal/client';
import { useRouterCache } from '../client-core-utils/caches.js';
import { useHmrRefetch } from '../client-core-utils/hmr.js';
import { useInitialRoute } from '../client-core-utils/initial-route.js';
import {
  getRouteUrl,
  isSameOrigin,
  isSameRoute,
  isSameRscRoute,
  otherOriginError,
  parseRoute,
  withDocumentAuthority,
} from '../client-core-utils/route-url.js';
import type { ServerFunctionRouting } from '../client-core-utils/server-function-routing.js';
import { useServerFunctionRouting } from '../client-core-utils/server-function-routing.js';
import type { RouteProps } from '../isomorphic-utils/route-path.js';
import {
  INTENT_ID,
  IS_STATIC_ID,
  ROUTE_ID,
  getRouteFromElements,
  getRouteSlotId,
  has404FromElements,
  isMetaKey,
  isStaticFromElements,
} from '../isomorphic-utils/router-protocol.js';
import { canPaintInstantOverlay, useStartInstantPaint } from './instant-navigation.js';
import { dispatchChangeRoute } from './router-context.js';
import type { ChangeRoute, ChangeRouteOptions } from './router-context.js';
import {
  ROUTER_STATE_ID,
  createRouterState,
  getInstantSlotIds,
  getRouterState,
  resolveServerRedirect,
  getSettledRoute as resolveSettledRoute,
} from './router-state.js';
import type { RouterState } from './router-state.js';
import { scrollToHash, shouldScrollForRouteChange } from './scroll.js';

type Elements = Readonly<Record<string | symbol, unknown>>;

type HistoryIntent = ChangeRouteOptions['history'];

type NavigationAttempt = {
  route: RouteProps;
  url: URL;
  follows: number;
};

type NavigationError = { error: unknown };

type NavigationRequest = {
  controller: AbortController;
  navigating: boolean;
  target: Pick<RouteProps, 'path' | 'query'>;
  base: Elements;
  queuedState?: RouterState;
};

type Navigation = {
  route: RouteProps;
  changeRoute: ChangeRoute;
  getElements: () => Elements;
  isCurrentRoute: (source: Elements) => boolean;
  error: NavigationError | undefined;
};

const commitHistory = (url: URL, mode: HistoryIntent): void => {
  if (mode === null || window.location.href === url.href) {
    return;
  }
  if (mode === 'push') {
    window.history.pushState(window.history.state, '', url);
    return;
  }
  window.history.replaceState(window.history.state, '', url);
};

const reloadWithUrl = (url: URL) => {
  window.history.pushState(window.history.state, '', url);
  window.location.reload();
};

export function useNavigation(
  elements: Elements,
  fallbackRoute: RouteProps,
  routeInterceptor: ((route: RouteProps) => RouteProps | false) | undefined,
  serverFunctionRouting: ServerFunctionRouting,
): Navigation {
  const cache = useRouterCache();
  const initialRoute = useInitialRoute(fallbackRoute);
  const has404 = has404FromElements(elements);
  const initialElementsRef = useRef(elements);
  useEffect(() => {
    cache.learnStaticFromElements(initialElementsRef.current);
  }, [cache]);

  const committedElementsRef = useRef(elements);
  useLayoutEffect(() => {
    committedElementsRef.current = elements;
  }, [elements]);
  const getElements = useCallback(() => committedElementsRef.current, []);

  const startInstantPaint = useStartInstantPaint(getElements);
  const mergeElements = useMergeElements();
  const registerRscReloadListener = useRegisterRscReloadListener();
  const [navigationError, setNavigationError] = useState<NavigationError>();
  useEffect(() => {
    if (import.meta.hot) {
      // Router owns the HMR target; replace Minimal's initial-path listener.
      registerRscReloadListener(() => {}, { replace: true });
    }
  }, [registerRscReloadListener]);

  const routerState = getRouterState(elements);
  const routeData = elements[ROUTE_ID];
  const isStatic = isStaticFromElements(elements);
  const destination = useMemo(
    (): { route: RouteProps; url?: URL } =>
      routerState
        ? resolveServerRedirect(
            { [ROUTE_ID]: routeData, [IS_STATIC_ID]: isStatic },
            routerState,
            initialRoute.path,
          )
        : { route: { ...initialRoute } },
    [routeData, isStatic, routerState, initialRoute],
  );
  const { route } = destination;
  const requestRef = useRef<NavigationRequest>(undefined);
  const appliedRef = useRef<{ state: RouterState; href: string }>(undefined);
  const destinationHref = destination.url?.href;
  const currentHash = route.hash;
  useLayoutEffect(() => {
    if (
      routerState &&
      requestRef.current?.queuedState === routerState &&
      !getInstantSlotIds(elements)
    ) {
      if (!routerState.failedFrom) {
        cache.learnStaticFromElements(elements);
      }
      requestRef.current = undefined;
    }
    if (!routerState || !destinationHref) {
      return;
    }
    const originalState = routerState.originalState ?? routerState;
    const applied = appliedRef.current?.state === originalState;
    if (!applied || appliedRef.current?.href !== destinationHref) {
      commitHistory(new URL(destinationHref), applied ? 'replace' : routerState.history);
    }
    appliedRef.current = { state: originalState, href: destinationHref };
    if (applied || !routerState.scroll) {
      return;
    }
    const { pathChanged } = routerState.scroll;
    scrollToHash(currentHash, pathChanged ? 'instant' : 'auto', pathChanged);
  }, [cache, elements, routerState, destinationHref, currentHash]);

  const replaceRequest = useCallback((next?: NavigationRequest) => {
    const superseded = requestRef.current;
    requestRef.current = next;
    if (superseded && !superseded.queuedState) {
      superseded.controller.abort();
    }
  }, []);

  const getSettledRoute = useCallback(
    () => resolveSettledRoute(getElements(), initialRoute),
    [getElements, initialRoute],
  );
  const getRefetchRoute = useCallback(() => {
    const request = requestRef.current;
    return request?.queuedState && !request.queuedState.failedFrom
      ? resolveSettledRoute(request.base, initialRoute)
      : getSettledRoute();
  }, [getSettledRoute, initialRoute]);
  const onBeforeHmrRefetch = useCallback(() => {
    if (
      import.meta.hot &&
      (requestRef.current?.queuedState ?? getRouterState(getElements()))?.failedFrom
    ) {
      window.location.reload();
    }
    replaceRequest();
  }, [getElements, replaceRequest]);
  useHmrRefetch({
    getSettledRoute: getRefetchRoute,
    onBeforeRefetch: onBeforeHmrRefetch,
  });

  const changeRoute: ChangeRoute = useCallback(
    async function changeRoute(nextRoute, options) {
      if (options.url && !isSameOrigin(options.url)) {
        const error = otherOriginError(options.url);
        setNavigationError({ error });
        throw error;
      }
      const elements = getElements();
      const settledRoute =
        getRouterState(elements)?.failedFrom ?? resolveSettledRoute(elements, initialRoute);
      if (options.refetch && requestRef.current?.navigating) {
        return;
      }
      const retainedElements = requestRef.current?.base;
      const base = retainedElements ?? elements;
      let responseFallback: Elements | undefined;
      const mergeWithCachedRoute = (
        prevPromise: Promise<Elements>,
        patchPromise: Promise<Elements>,
      ) =>
        Promise.all([prevPromise, patchPromise]).then(([prev, patch]) => {
          const route = getRouteFromElements(patch);
          const slotId = route && getRouteSlotId(route.path);
          const represented = getInstantSlotIds(prev);
          let available =
            responseFallback && represented
              ? combineElements(prev, responseFallback, {
                  filter: (key) =>
                    typeof key === 'string' && !represented.has(key) && !Object.hasOwn(prev, key),
                })
              : prev;
          const cachedElements =
            slotId && responseFallback && slotId in responseFallback ? responseFallback : base;
          if (slotId && !(slotId in available) && slotId in cachedElements) {
            available = combineElements(available, cachedElements, {
              filter: (key) => key === slotId,
            });
          }
          return combineElements(available, patch);
        });
      const loadedRoute =
        getRouterState(base)?.failedFrom ??
        (retainedElements && getRouteFromElements(retainedElements)) ??
        settledRoute;
      const changesRoute =
        !isSameRscRoute(nextRoute, settledRoute) ||
        !isSameRscRoute(nextRoute, getRouteFromElements(base) ?? settledRoute);
      const shouldRefetch = options.adopt !== undefined || (options.refetch ?? changesRoute);
      const canReuseStatic =
        options.adopt === undefined && cache.canReuseStaticRoute(nextRoute, base);
      if (
        options.pendingTransition &&
        shouldRefetch &&
        !canReuseStatic &&
        !canPaintInstantOverlay(cache, options.follows ?? 0, nextRoute, getElements())
      ) {
        const schedule = options.pendingTransition;
        return new Promise<void>((resolve, reject) => {
          schedule(async () => {
            try {
              await changeRoute(nextRoute, {
                ...options,
                pendingTransition: undefined,
              });
              resolve();
            } catch (e) {
              reject(e);
            }
          });
        });
      }
      const controller = new AbortController();
      const request: NavigationRequest = {
        controller,
        navigating: !options.refetch && changesRoute,
        target: nextRoute,
        base,
      };
      controller.signal.addEventListener('abort', () => {
        if (requestRef.current) {
          options.onSuperseded?.();
        }
      });
      replaceRequest(request);
      if (requestRef.current !== request) {
        return;
      }
      setNavigationError(undefined);
      if (import.meta.hot) {
        registerRscReloadListener(() => {}, { replace: true });
      }
      const routeUrl = options.url ? withDocumentAuthority(options.url) : getRouteUrl(nextRoute);
      const initialAttempt: NavigationAttempt = {
        route: nextRoute,
        url: routeUrl,
        follows: options.follows ?? 0,
      };
      const requestedPathChanged = initialAttempt.route.path !== settledRoute.path;
      const createStateForAttempt = (
        attempt: NavigationAttempt,
        history: HistoryIntent,
      ): RouterState =>
        createRouterState(attempt.route, attempt.url, {
          history,
          scroll: options.shouldScroll,
          pathChanged: requestedPathChanged || attempt.route.path !== settledRoute.path,
          follows: attempt.follows,
        });
      const initialState = createStateForAttempt(initialAttempt, options.history);
      if (canReuseStatic || !shouldRefetch) {
        const routePatch = {
          [ROUTE_ID]: [nextRoute.path, nextRoute.query],
          [INTENT_ID]: isSameRscRoute(nextRoute, settledRoute) ? getElements()[INTENT_ID] : null,
          ...(canReuseStatic ? { [IS_STATIC_ID]: true } : {}),
        };
        request.queuedState = initialState;
        const patch = combineElements(routePatch, {
          [ROUTER_STATE_ID]: initialState,
        });
        request.base = options.refetch === false ? patch : combineElements(base, patch);
        void mergeElements(patch, mergeWithCachedRoute);
        return;
      }
      const initialFollows = options.follows ?? 0;
      const instantResponse = options.instant
        ? startInstantPaint(initialAttempt, initialState, controller.signal)
        : undefined;
      const instantBase = instantResponse ? cache.getPrefetchedElements(nextRoute) : undefined;
      const loadPatch = async (): Promise<Elements> => {
        const adopt = options.adopt ?? instantResponse;
        const outcome = await cache.load(nextRoute, {
          signal: controller.signal,
          refetch: shouldRefetch,
          has404,
          base,
          url: routeUrl,
          follows: initialFollows,
          ...(adopt ? { adopt } : {}),
        });
        if (requestRef.current !== request) {
          return {};
        }
        if (outcome.type === 'aborted') {
          requestRef.current = undefined;
          return {};
        }
        const historyIntent =
          outcome.follows > initialFollows && (instantResponse || options.history === null)
            ? 'replace'
            : options.history;
        if (outcome.type === 'leave') {
          commitHistory(outcome.url, historyIntent);
          window.location.replace(outcome.location.href);
          return {};
        }
        if (outcome.type === 'failed') {
          const { error } = outcome;
          if (shouldReloadForBuildIdMismatch(error, outcome.follows === 0)) {
            reloadWithUrl(outcome.url);
            return {};
          }
          commitHistory(outcome.url, historyIntent);
          const failureState: RouterState = {
            ...createRouterState(outcome.route, outcome.url, {
              history: null,
              scroll: false,
              pathChanged: false,
              follows: outcome.follows,
            }),
            failedFrom: loadedRoute,
          };
          const patch = {
            ...(instantResponse
              ? {
                  [ROUTE_ID]: base[ROUTE_ID],
                  [IS_STATIC_ID]: base[IS_STATIC_ID],
                }
              : {}),
            [ROUTER_STATE_ID]: failureState,
          };
          request.navigating = false;
          request.queuedState = failureState;
          const baseRoute = resolveSettledRoute(base, initialRoute);
          request.base = combineElements(base, {
            ...patch,
            [ROUTE_ID]: [baseRoute.path, baseRoute.query],
          });
          startTransition(() => {
            void mergeElements(patch, (prevPromise) =>
              prevPromise.then((prev) => {
                const origin = instantResponse
                  ? baseRoute
                  : resolveSettledRoute(prev, initialRoute);
                return combineElements(prev, {
                  ...patch,
                  [ROUTE_ID]: [origin.path, origin.query],
                });
              }),
            );
          });
          setNavigationError({ error });
          throw error;
        }
        const adopted =
          outcome.type === 'loaded' && !!instantResponse && outcome.follows === initialFollows;
        const responsePatch =
          outcome.type === 'reused'
            ? {
                [ROUTE_ID]: [outcome.route.path, outcome.route.query],
                [INTENT_ID]: null,
                [IS_STATIC_ID]:
                  cache.canReuseStaticRoute(outcome.route, base) || isStaticFromElements(base),
              }
            : outcome.elements;
        const destination = resolveServerRedirect(
          responsePatch,
          createStateForAttempt(outcome, historyIntent),
          outcome.route.path,
        );
        const state =
          adopted && isSameRoute(destination.route, initialAttempt.route)
            ? initialState
            : {
                ...createStateForAttempt(
                  { ...destination, follows: outcome.follows },
                  historyIntent,
                ),
                ...(adopted ? { originalState: initialState } : {}),
              };
        request.target = destination.route;
        request.queuedState = state;
        const patch = combineElements(responsePatch, {
          [ROUTER_STATE_ID]: state,
        });
        const cacheBase = combineElements(
          adopted && instantBase ? combineElements(base, instantBase) : base,
          patch,
        );
        request.base = adopted ? { ...cacheBase } : cacheBase;
        if (adopted) {
          responseFallback = instantBase
            ? combineElements(instantBase, responsePatch)
            : responsePatch;
          return combineElements({}, patch, {
            filter: (key) => key === ROUTER_STATE_ID || (typeof key === 'string' && isMetaKey(key)),
          });
        }
        const responseRoute = getRouteFromElements(patch);
        if (
          responseRoute &&
          !isSameRscRoute(responseRoute, instantResponse ? initialAttempt.route : settledRoute)
        ) {
          const slotId = getRouteSlotId(responseRoute.path);
          const routePatch = combineElements({}, patch, {
            filter: (key) => typeof key === 'string' && (key === slotId || isMetaKey(key)),
          });
          startTransition(() => {
            void mergeElements(routePatch, mergeWithCachedRoute);
          });
        }
        return patch;
      };
      const patchPromise = loadPatch();
      if (instantResponse) {
        try {
          await instantResponse;
        } catch {
          startTransition(() => {
            void mergeElements(patchPromise, mergeWithCachedRoute);
          });
          await patchPromise;
          return;
        }
        const patch = await patchPromise;
        if (getRouterState(patch)) {
          startTransition(() => {
            void mergeElements(patch, mergeWithCachedRoute);
          });
        }
        return;
      }
      await mergeElements(patchPromise, mergeWithCachedRoute);
    },
    [
      cache,
      initialRoute,
      startInstantPaint,
      mergeElements,
      getElements,
      replaceRequest,
      has404,
      registerRscReloadListener,
    ],
  );

  const getPendingRoute = useCallback(() => requestRef.current?.target, []);
  const isCurrentRoute = useCallback(
    (source: Elements) => {
      const committed = getElements();
      const state = getRouterState(source);
      const request = requestRef.current;
      return (
        getRouterState(committed) === state &&
        committed[INTENT_ID] === source[INTENT_ID] &&
        (!request || (!!request.queuedState && request.queuedState === state))
      );
    },
    [getElements],
  );
  const applyRouteResponse = useCallback(
    async (responseElements: Elements) => {
      const nextRoute = getRouteFromElements(responseElements)!;
      const current = getSettledRoute();
      const sameRoute =
        current.path === nextRoute.path &&
        (isStaticFromElements(responseElements) || current.query === nextRoute.query);
      const is404 = nextRoute.path === '/404';
      await dispatchChangeRoute(changeRoute, sameRoute ? current : nextRoute, {
        adopt: Promise.resolve(responseElements),
        shouldScroll: false,
        history: sameRoute || is404 ? null : 'push',
        ...(is404 ? { url: new URL(window.location.href) } : {}),
      }).catch(() => {});
    },
    [changeRoute, getSettledRoute],
  );
  useServerFunctionRouting(serverFunctionRouting, {
    getSettledRoute,
    getPendingRoute,
    applyRouteResponse,
  });

  useEffect(() => {
    const callback = () => {
      const popped = parseRoute(new URL(window.location.href));
      const nextRoute = routeInterceptor ? routeInterceptor(popped) : popped;
      if (!nextRoute) {
        return;
      }
      startTransition(() => {
        changeRoute(nextRoute, {
          shouldScroll: shouldScrollForRouteChange(nextRoute, getSettledRoute()),
          history: 'replace',
          // keep the url the browser moved to; an interceptor rewrite replaces it
          url: isSameRoute(nextRoute, popped)
            ? new URL(window.location.href)
            : getRouteUrl(nextRoute),
        }).catch((err) => {
          console.error('Error while navigating back:', err);
        });
      });
    };
    window.addEventListener('popstate', callback);
    return () => {
      window.removeEventListener('popstate', callback);
    };
  }, [changeRoute, routeInterceptor, getSettledRoute]);

  return {
    route,
    changeRoute,
    getElements,
    isCurrentRoute,
    error: navigationError,
  };
}
