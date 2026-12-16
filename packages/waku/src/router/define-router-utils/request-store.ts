import { AsyncLocalStorage } from 'node:async_hooks';
import { unstable_createWeakPromise as createWeakPromise } from 'waku/minimal/server';
import type { RouteIntentData } from '../isomorphic-utils/router-protocol.js';

export type HandlerInterceptor = <T>(next: () => Promise<T>) => Promise<T>;

export type ServerFunctionContext = {
  origin: readonly [rscPath: string, rscParams: unknown] | undefined;
  refreshRequested: boolean;
};

type RouterStore = {
  req: Request;
  rscPath?: string;
  rscParams?: unknown;
  serverFunction?: ServerFunctionContext | undefined;
  nonce?: string;
  intent?: ReturnType<typeof createRouteIntent>;
};

const routerStorage = new AsyncLocalStorage<RouterStore>();

const immutableRenderCacheIdStorage = new AsyncLocalStorage<string>();

export function runImmutableRender<T>(cacheId: string, fn: () => T): T {
  return immutableRenderCacheIdStorage.run(cacheId, fn);
}

export function warnIfImmutableRender(caller: string) {
  const cacheId = immutableRenderCacheIdStorage.getStore();
  if (cacheId !== undefined) {
    console.warn(
      `[waku] ${caller} ran while rendering a static element (${cacheId}). Static output is cached, so later requests and production builds ignore the intent. Render it dynamically instead (render: 'dynamic', or a mutable source in a custom router).`,
    );
  }
}

const createRouteIntent = (signal: AbortSignal) => {
  const { promise, resolve } = createWeakPromise();
  let value: RouteIntentData | undefined;
  return {
    promise,
    get value() {
      return value;
    },
    record(intent: RouteIntentData) {
      if (value || signal.aborted) {
        return;
      }
      value = intent;
      resolve(JSON.stringify(intent));
    },
  };
};

export function getRouteIntent() {
  const store = routerStorage.getStore();
  if (!store) {
    throw new Error('Route intent is not available.');
  }
  return (store.intent ??= createRouteIntent(store.req.signal));
}

export function runWithRouterStore<T>(store: RouterStore, fn: () => T): T {
  return routerStorage.run(store, fn);
}

/**
 * Access the request being handled. Available while the router handles a
 * request or builds a page: in a render, a server function, an API route
 * handler, a handler interceptor, or `unstable_defineRouter`'s `resolve`.
 * Throws if called outside that scope, such as at module scope.
 *
 * `url` is the URL the request was sent to, which is Waku's RSC URL after a
 * client navigation, so read the route with `unstable_parseRouterRequest`. For
 * a server function called from the client, that is the route the call would
 * render again, which the caller chooses, so pass the function any route data
 * it needs as arguments. Inside an API route handler, the handler's own `req`
 * has its pathname relative to the base path and shares this request's body,
 * so read the body from it. A static render runs at build time against a
 * synthetic request, so read request data only in dynamic renders.
 *
 * @example
 * import { getRequest } from 'waku/router/server';
 *
 * const Country = () => {
 *   const country = getRequest().headers.get('cf-ipcountry') ?? 'unknown';
 *   return <p>{country}</p>;
 * };
 */
export function getRequest(): Request {
  const store = routerStorage.getStore();
  if (!store) {
    throw new Error('Request is not available.');
  }
  return store.req;
}

export function setRscPath(rscPath: string) {
  const store = routerStorage.getStore();
  if (store) {
    store.rscPath = rscPath;
  }
}

export function setRscParams(rscParams: unknown) {
  const store = routerStorage.getStore();
  if (store) {
    store.rscParams = rscParams;
  }
}

export function getRscPath(): string | undefined {
  return routerStorage.getStore()?.rscPath;
}

export function getRscParams(): unknown {
  return routerStorage.getStore()?.rscParams;
}

export function setServerFunctionContext(
  context: ServerFunctionContext | undefined,
) {
  const store = routerStorage.getStore();
  if (store) {
    store.serverFunction = context;
  }
}

export function getServerFunctionContext(): ServerFunctionContext {
  const context = routerStorage.getStore()?.serverFunction;
  if (!context) {
    throw new Error('Server function context is not available.');
  }
  return context;
}

/**
 * Set the nonce applied to framework inline scripts for the current request.
 * Call this from a handler interceptor (e.g. bridging a Hono middleware's
 * generated nonce) before rendering.
 */
export function setNonce(nonce: string): void {
  const store = routerStorage.getStore();
  if (store) {
    store.nonce = nonce;
  }
}

export function getNonce(): string | undefined {
  return routerStorage.getStore()?.nonce;
}
