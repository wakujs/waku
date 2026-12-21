'use client';

import {
  use,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import {
  Root_UNSTABLE as Root,
  Slot_UNSTABLE as Slot,
  useElementsPromise_UNSTABLE as useElementsPromise,
} from 'waku/minimal/client';
import type { Unstable_RscEnhancer } from 'waku/minimal/client';
import { useRouterCache } from './client-core-utils/caches.js';
import type { PrefetchOptions } from './client-core-utils/caches.js';
import { RouterHostContext } from './client-core-utils/host.js';
import type { RouterHost } from './client-core-utils/host.js';
import { useInitialRscParams } from './client-core-utils/initial-route.js';
import {
  isSameOrigin,
  otherOriginError,
  parseRoute,
  resolveRouteHref,
} from './client-core-utils/route-url.js';
import type { ServerFunctionRouting } from './client-core-utils/server-function-routing.js';
import { createServerFunctionRouting } from './client-core-utils/server-function-routing.js';
import { useNavigation } from './client-utils/navigation.js';
import {
  MissingRouteHandler,
  RenderError,
} from './client-utils/render-error.js';
import { RouteIntent } from './client-utils/route-intent.js';
import {
  prefetchRouteUnlessReusable,
  preloadRouteModules,
} from './client-utils/route-prefetch.js';
import {
  RouterContext,
  dispatchChangeRoute,
} from './client-utils/router-context.js';
import {
  getRouterState,
  serverRedirectEnhancer,
} from './client-utils/router-state.js';
import { shouldScrollByDefault } from './client-utils/scroll.js';
import type { NavigationHref } from './isomorphic-utils/build-route-href.js';
import type { RouteProps } from './isomorphic-utils/route-path.js';
import {
  encodeRequestedRoutePath,
  getRouteSlotId,
} from './isomorphic-utils/router-protocol.js';

export { ErrorBoundary } from './client-core-utils/error-boundary.js';
export { useParams as useParams_UNSTABLE } from './client-core-utils/route-hooks.js';
export {
  useSearch as useSearch_UNSTABLE,
  useSetSearch as useSetSearch_UNSTABLE,
} from './client-core-utils/search.js';
export { Slice } from './client-core-utils/slice.js';
export {
  Link,
  useNavigationStatus as useNavigationStatus_UNSTABLE,
} from './client-utils/link.js';
export type { LinkProps } from './client-utils/link.js';

type NavigateOptions = {
  /**
   * Whether the link should scroll on navigation.
   * - `true`: always scroll
   * - `false`: never scroll
   * - `undefined`: scroll on path/hash change (not on query-only change)
   */
  scroll?: boolean;
  /**
   * Commit instantly: paint the cached shell + its `<Suspense>` fallbacks right
   * away and stream the dynamic parts in, instead of waiting for the response.
   */
  unstable_instant?: boolean;
  /**
   * Called when a newer navigation, such as a `<Link>` click, another `push`,
   * `reload()`, or back/forward, cancels this one while its response is pending.
   * An instant navigation can already have painted its shell. Accepted
   * responses are not cancelled while their components finish rendering.
   */
  unstable_onSuperseded?: () => void;
};

/**
 * Resolves once the requested navigation has been handled: after its response
 * when the route needs one, right away when it does not, and when a newer
 * navigation supersedes it (see `unstable_onSuperseded`). Rejects and leaves
 * the page as it is when the href is on another origin. Rejects and reports
 * through the router error boundary when the route fetch fails, including an
 * HTTP 404 without a custom page. A network HTTP 404 follows the custom page
 * before this resolves. A streamed redirect or not-found intent can be
 * handled after this resolves, including handing an absolute redirect to the
 * browser. It does not wait for React to render, so the address bar may still
 * show the previous URL.
 * After a browser handoff, recovery from a cancelled departure requires a new
 * navigation or reload. Use a native anchor for cancelable document navigation.
 */
type Navigate = (
  to: NavigationHref,
  options?: NavigateOptions,
) => Promise<void>;

/**
 * Fetches whatever it is given, including the route already on screen, so it
 * can warm the cache for a later reload. `<Link>` prefetching is automatic and
 * skips a target the router is already showing.
 */
type Prefetch = (to: NavigationHref, options?: PrefetchOptions) => void;

type ReloadOptions = {
  /**
   * Whether to scroll to the top after the reload. Defaults to `true`; pass
   * `false` to keep the scroll position.
   */
  scroll?: boolean;
};

const useRouterOrThrow = () => {
  const router = useContext(RouterContext);
  if (!router) {
    throw new Error('Missing Router');
  }
  return router;
};

/**
 * Current route fields plus navigation helpers (`push`, `replace`, `reload`,
 * `back`, `forward`, `prefetch`).
 *
 * `push` / `replace` settle as described on their return type: handled
 * navigation, not paint-finished. `reload` refetches the current location.
 * `prefetch` warms a route for a later navigation or reload; `<Link>`
 * prefetching is automatic and skips the route already on screen.
 */
export function useRouter() {
  const router = useRouterOrThrow();
  const { route, changeRoute, getElements } = router;
  const cache = useRouterCache();
  const navigate = useCallback(
    async (
      history: 'push' | 'replace',
      to: NavigationHref,
      options?: NavigateOptions,
    ) => {
      const url = new URL(resolveRouteHref(to), window.location.href);
      if (!isSameOrigin(url)) {
        throw otherOriginError(url);
      }
      return dispatchChangeRoute(changeRoute, parseRoute(url), {
        shouldScroll: options?.scroll ?? shouldScrollByDefault(url),
        history,
        url,
        instant: options?.unstable_instant,
        onSuperseded: options?.unstable_onSuperseded,
      });
    },
    [changeRoute],
  );
  const push = useCallback<Navigate>(
    (to, options) => navigate('push', to, options),
    [navigate],
  );
  const replace = useCallback<Navigate>(
    (to, options) => navigate('replace', to, options),
    [navigate],
  );
  const reload = useCallback(
    async (options?: ReloadOptions) => {
      const url = new URL(window.location.href);
      await dispatchChangeRoute(changeRoute, parseRoute(url), {
        shouldScroll: options?.scroll ?? true,
        refetch: true,
        history: 'replace',
        url, // reloading moves nothing
      });
    },
    [changeRoute],
  );
  const back = useCallback(() => {
    window.history.back();
  }, []);
  const forward = useCallback(() => {
    window.history.forward();
  }, []);
  const prefetch = useCallback<Prefetch>(
    (to, options) => {
      const url = new URL(resolveRouteHref(to), window.location.href);
      if (!isSameOrigin(url)) {
        return;
      }
      const next = parseRoute(url);
      preloadRouteModules(next.path);
      prefetchRouteUnlessReusable(cache, next, options, getElements);
    },
    [cache, getElements],
  );
  return {
    ...route,
    push,
    replace,
    reload,
    back,
    forward,
    prefetch,
  };
}

const createServerStub = (name: string) => () => {
  throw new Error(`${name} is not in the server`);
};

const InnerRouter = ({
  serverFunctionRouting,
  fallbackRoute,
  routeInterceptor,
}: {
  serverFunctionRouting: ServerFunctionRouting;
  fallbackRoute: RouteProps;
  routeInterceptor: ((route: RouteProps) => RouteProps | false) | undefined;
}) => {
  const elementsPromise = useElementsPromise();
  const elements = use(elementsPromise);
  const {
    route: currentRoute,
    changeRoute,
    getElements,
    isCurrentRoute,
    error: navigationError,
  } = useNavigation(
    elements,
    fallbackRoute,
    routeInterceptor,
    serverFunctionRouting,
  );

  const [intentError, setIntentError] = useState<{
    error: unknown;
    scope: ReturnType<typeof getRouterState>;
  }>();
  const onIntentError = useCallback(
    (error: unknown, source: Readonly<Record<string | symbol, unknown>>) => {
      setIntentError({ error, scope: getRouterState(source) });
    },
    [],
  );
  const error =
    navigationError ??
    (intentError?.scope === getRouterState(elements) ? intentError : undefined);

  const navigate = useCallback<RouterHost['navigate']>(
    async (href, opts) => {
      const url = new URL(href, window.location.href);
      if (!isSameOrigin(url)) {
        throw otherOriginError(url);
      }
      return dispatchChangeRoute(changeRoute, parseRoute(url), {
        shouldScroll: opts.scroll ?? shouldScrollByDefault(url),
        history: opts.history,
        url,
      });
    },
    [changeRoute],
  );
  const host = useMemo(
    (): RouterHost => ({ route: currentRoute, navigate }),
    [currentRoute, navigate],
  );

  const routeElement = error ? (
    <RenderError error={error.error} />
  ) : (
    <Slot id={getRouteSlotId(currentRoute.path)} />
  );
  const rootAvailable =
    'root' in elements && (!error || elements.root !== null);
  return (
    <RouterContext
      value={{
        route: currentRoute,
        changeRoute,
        getElements,
        isCurrentRoute,
      }}
    >
      <RouterHostContext value={host}>
        <RouteIntent onError={onIntentError} />
        <MissingRouteHandler>
          {rootAvailable ? <Slot id="root">{routeElement}</Slot> : routeElement}
        </MissingRouteHandler>
      </RouterHostContext>
    </RouterContext>
  );
};

const EMPTY_RSC_ENHANCERS: readonly Unstable_RscEnhancer[] = [];
const mountedServerFunctionRoutings: ServerFunctionRouting[] = [];
const serverFunctionRoutingEnhancer: Unstable_RscEnhancer =
  (next) => (rscPath, rscParams, options) => {
    if (options.type !== 'call') {
      return next(rscPath, rscParams, options);
    }
    const serverFunctionRouting = mountedServerFunctionRoutings.at(-1);
    if (!serverFunctionRouting) {
      throw new Error(
        'Server function routing is not connected. Call mount-time server functions from useEffect, not useLayoutEffect.',
      );
    }
    return serverFunctionRouting.enhancer(next)(rscPath, rscParams, options);
  };
const routerRscEnhancers = new WeakMap<
  readonly Unstable_RscEnhancer[],
  readonly Unstable_RscEnhancer[]
>();

const getRouterRscEnhancers = (enhancers: readonly Unstable_RscEnhancer[]) => {
  let pipeline = routerRscEnhancers.get(enhancers);
  if (!pipeline) {
    pipeline = [
      ...enhancers,
      serverRedirectEnhancer,
      serverFunctionRoutingEnhancer,
    ];
    routerRscEnhancers.set(enhancers, pipeline);
  }
  return pipeline;
};

/**
 * Client router root. Each instance provides navigation state to its
 * descendants. Instances can start from different `initialRoute` values, but
 * navigation uses the document's shared URL and history. Server function
 * calls use the most recently mounted Minimal Root. `initialRoute` defaults
 * to the current browser location.
 */
export function Router({
  initialRoute = parseRoute(new URL(window.location.href)),
  unstable_routeInterceptor,
  unstable_rscEnhancers = EMPTY_RSC_ENHANCERS,
}: {
  initialRoute?: RouteProps;
  /**
   * Initial input and transport enhancers, last entry outermost. Snapshotted
   * once per mount; keep the array reference stable across renders, including
   * initial Suspense retries. Create it before rendering React and remount to
   * change it with a new array. Router redirect and server function routing wrap this
   * list, so result caches here do not retain their reconciled metadata.
   */
  unstable_rscEnhancers?: readonly Unstable_RscEnhancer[];
  /**
   * Intercepts browser history navigation (back/forward) before it commits;
   * programmatic navigation and `Link` clicks are not intercepted. Return
   * `false` to ignore the pop (the address bar has already moved); otherwise
   * return the route to render.
   */
  unstable_routeInterceptor?: (route: RouteProps) => RouteProps | false;
}) {
  const [serverFunctionRouting] = useState(createServerFunctionRouting);
  const [rscEnhancers] = useState(() =>
    getRouterRscEnhancers(unstable_rscEnhancers),
  );
  useLayoutEffect(() => {
    mountedServerFunctionRoutings.push(serverFunctionRouting);
    return () => {
      mountedServerFunctionRoutings.splice(
        mountedServerFunctionRoutings.lastIndexOf(serverFunctionRouting),
        1,
      );
    };
  }, [serverFunctionRouting]);
  const initialRscPath = encodeRequestedRoutePath(initialRoute.path);
  const initialRscParams = useInitialRscParams(
    initialRscPath,
    initialRoute.query,
  );
  return (
    <Root
      initialRscPath={initialRscPath}
      initialRscParams={initialRscParams}
      rscEnhancers={rscEnhancers}
    >
      <MissingRouteHandler>
        <InnerRouter
          serverFunctionRouting={serverFunctionRouting}
          fallbackRoute={initialRoute}
          routeInterceptor={unstable_routeInterceptor}
        />
      </MissingRouteHandler>
    </Root>
  );
}

export function INTERNAL_ServerRouter({ route }: { route: RouteProps }) {
  const routeElement = <Slot id={getRouteSlotId(route.path)} />;
  return (
    <RouterContext
      value={{
        route,
        changeRoute: createServerStub('changeRoute'),
      }}
    >
      <RouterHostContext
        value={{
          route,
          navigate: createServerStub('navigate'),
        }}
      >
        {/* Match the client tree so useId stays stable during hydration. */}
        <RouteIntent onError={() => {}} />
        <MissingRouteHandler>
          <Slot id="root">{routeElement}</Slot>
        </MissingRouteHandler>
      </RouterHostContext>
    </RouterContext>
  );
}
