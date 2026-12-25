// @vitest-environment happy-dom

import { StrictMode, Suspense, act, startTransition, use, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ETAGS_HEADER, ETAGS_ID } from '../src/lib/utils-isomorphic/etags.js';
import { callServerRsc } from '../src/minimal/client-runtime.js';
import { clearInitialRscEntries } from '../src/minimal/client-utils/initial-rsc-store.js';
import { Children_UNSTABLE as Children } from '../src/minimal/client.js';
import type { Unstable_RscEnhancer } from '../src/minimal/client.js';
import { ErrorBoundary, Link, Router, useRouter } from '../src/router/client.js';
import {
  ACTION_LOCATION_HEADER,
  IS_ORIGIN_ID,
  IS_STATIC_ID,
  ROUTE_ID,
  getRouteSlotId,
} from '../src/router/isomorphic-utils/router-protocol.js';

const decode = vi.hoisted(() => vi.fn());
vi.mock('react-server-dom-webpack/client', () => ({
  default: {
    createFromFetch: async (response: Promise<Response>) => {
      const elements = decode();
      await response;
      return elements;
    },
    encodeReply: async () => '',
    createTemporaryReferenceSet: () => new Map(),
  },
}));

const roots: ReturnType<typeof createRoot>[] = [];
const pending: (() => void)[] = [];

const deferred = <T,>(fallback: T) => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  pending.push(() => resolve(fallback));
  return { promise, resolve };
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubEnv('WAKU_CONFIG_BASE_PATH', '/');
  vi.stubGlobal('fetch', async () => new Response('{}'));
  decode.mockReset();
  window.history.replaceState({}, '', '/start');
});

afterEach(async () => {
  await act(async () => roots.splice(0).forEach((root) => root.unmount()));
  await act(async () => pending.splice(0).forEach((resolve) => resolve()));
  document.body.replaceChildren();
  clearInitialRscEntries();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const mount = async (rscEnhancers: readonly Unstable_RscEnhancer[] = []) => {
  let api!: {
    router: ReturnType<typeof useRouter>;
  };
  const Probe = () => {
    const router = useRouter();
    useEffect(() => {
      api = { router };
    });
    return (
      <ErrorBoundary>
        <Children />
      </ErrorBoundary>
    );
  };
  decode.mockReturnValue({
    root: <Probe />,
    [getRouteSlotId('/start')]: 'start',
    [ROUTE_ID]: ['/start', window.location.search.slice(1)],
    [IS_STATIC_ID]: false,
  });
  const container = document.createElement('div');
  document.body.append(container);
  const errors = vi.fn();
  const root = createRoot(container, {
    onCaughtError: errors,
    onUncaughtError: errors,
  });
  roots.push(root);
  vi.stubGlobal('__WAKU_INITIAL_RSC__', {
    response: Promise.resolve(new Response('{}')),
  });
  await act(async () => {
    root.render(
      <StrictMode>
        <Suspense fallback="pending">
          <Router unstable_rscEnhancers={rscEnhancers} />
        </Suspense>
      </StrictMode>,
    );
  });
  expect(container.textContent).toBe('start');
  return {
    container,
    errors,
    getRouter: () => api.router,
    unmount: () => {
      root.unmount();
      roots.splice(roots.indexOf(root), 1);
    },
  };
};

test('a fallback Router reuses its configured bootstrap pipeline through Suspense retries', async () => {
  const response = deferred<Record<string, unknown>>({});
  decode.mockReturnValue(response.promise);
  const enhance = vi.fn<Unstable_RscEnhancer>((next) => next);
  const enhancers = [enhance];
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  const App = () => <Router unstable_rscEnhancers={enhancers} />;
  await act(async () => {
    root.render(
      <StrictMode>
        <Suspense fallback="pending">
          <App />
        </Suspense>
      </StrictMode>,
    );
  });
  expect(container.textContent).toBe('pending');
  expect(decode).toHaveBeenCalledOnce();
  expect(enhance).toHaveBeenCalledOnce();
  await act(async () => {
    response.resolve({
      root: <Children />,
      [getRouteSlotId('/start')]: 'start',
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    });
  });
  expect(container.textContent).toBe('start');
  expect(decode).toHaveBeenCalledOnce();
  expect(enhance).toHaveBeenCalledOnce();
});

test('Routers with the same configuration keep in-flight actions and committed callbacks isolated', async () => {
  const enhancers: readonly Unstable_RscEnhancer[] = [(next) => next];
  const first = await mount(enhancers);
  const response = deferred<Record<string, unknown>>({});
  decode.mockReturnValueOnce(response.promise);
  let action!: Promise<unknown>;
  await act(async () => {
    action = callServerRsc('action#first', []);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const second = await mount(enhancers);
  await act(async () => {
    response.resolve({
      [getRouteSlotId('/first')]: 'first action',
      [ROUTE_ID]: ['/first', ''],
      [IS_STATIC_ID]: false,
      _value: 'first value',
    });
    expect(await action).toBe('first value');
  });
  expect(first.container.textContent).toBe('first action');
  expect(first.getRouter().path).toBe('/first');
  expect(second.container.textContent).toBe('start');
  expect(second.getRouter().path).toBe('/start');
  decode.mockReturnValueOnce({
    [getRouteSlotId('/second')]: 'second action',
    [ROUTE_ID]: ['/second', ''],
    [IS_STATIC_ID]: false,
  });
  await act(async () => {
    await callServerRsc('action#second', []);
  });
  expect(first.container.textContent).toBe('first action');
  expect(second.container.textContent).toBe('second action');
  expect(second.getRouter().path).toBe('/second');
  await act(async () => second.unmount());
  decode.mockReturnValueOnce({
    [getRouteSlotId('/restored')]: 'restored first',
    [ROUTE_ID]: ['/restored', ''],
    [IS_STATIC_ID]: false,
  });
  await act(async () => {
    await callServerRsc('action#restored', []);
  });
  expect(first.container.textContent).toBe('restored first');
  expect(first.getRouter().path).toBe('/restored');
  expect(first.errors).not.toHaveBeenCalled();
  expect(second.errors).not.toHaveBeenCalled();
});

test('an action started by a route mount effect updates the route', async () => {
  const response = deferred<Record<string, unknown>>({});
  let action!: Promise<unknown>;
  const Start = () => {
    useEffect(() => {
      action = callServerRsc('action#mount', []);
    }, []);
    return 'start';
  };
  decode
    .mockReturnValueOnce({
      root: <Children />,
      [getRouteSlotId('/start')]: <Start />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    })
    .mockReturnValue(response.promise);
  const container = document.createElement('div');
  document.body.append(container);
  const errors = vi.fn();
  const root = createRoot(container, {
    onCaughtError: errors,
    onUncaughtError: errors,
  });
  roots.push(root);
  await act(async () => {
    root.render(
      <Suspense fallback="pending">
        <Router />
      </Suspense>,
    );
  });
  expect(container.textContent).toBe('start');
  expect(decode).toHaveBeenCalledTimes(2);
  await act(async () => {
    response.resolve({
      [getRouteSlotId('/next')]: 'next',
      [ROUTE_ID]: ['/next', ''],
      [IS_STATIC_ID]: false,
      _value: 'returned',
    });
    expect(await action).toBe('returned');
  });
  expect(errors).not.toHaveBeenCalled();
  expect(window.location.pathname).toBe('/next');
  expect(container.textContent).toBe('next');
});

test('a short-circuited action response still updates the route', async () => {
  const request = vi.fn<typeof fetch>(async () => new Response('{}'));
  vi.stubGlobal('fetch', request);
  const view = await mount([
    (next) =>
      async (...args) => {
        if (args[2].type !== 'call') {
          return next(...args);
        }
        return {
          elements: {
            [getRouteSlotId('/offline')]: 'offline',
            [ROUTE_ID]: ['/offline', ''],
            [IS_STATIC_ID]: false,
          },
          value: 'cached',
        };
      },
  ]);
  await act(async () => {
    expect(await callServerRsc('action#test', [])).toBe('cached');
  });
  expect(request).not.toHaveBeenCalled();
  expect(view.container.textContent).toBe('offline');
  expect(window.location.pathname).toBe('/offline');
  expect(view.errors).not.toHaveBeenCalled();
});

test('an action route update waits for inner response enhancers', async () => {
  const delayed = deferred(undefined);
  const view = await mount([
    (next) => async (path, params, options) => {
      const result = await next(path, params, options);
      await delayed.promise;
      return result;
    },
  ]);
  decode.mockReturnValue({
    [getRouteSlotId('/next')]: 'next',
    [ROUTE_ID]: ['/next', ''],
    [IS_STATIC_ID]: false,
    _value: 'returned',
  });
  let action!: Promise<unknown>;
  await act(async () => {
    action = callServerRsc('action#test', []);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(view.container.textContent).toBe('start');
  expect(window.location.pathname).toBe('/start');
  expect(view.errors).not.toHaveBeenCalled();
  await act(async () => {
    delayed.resolve(undefined);
    expect(await action).toBe('returned');
  });
  expect(view.container.textContent).toBe('next');
  expect(window.location.pathname).toBe('/next');
  expect(view.errors).not.toHaveBeenCalled();
});

test('an action route update pushes history after an earlier navigation', async () => {
  const view = await mount();
  decode.mockReturnValue({
    [getRouteSlotId('/middle')]: 'middle',
    [ROUTE_ID]: ['/middle', ''],
    [IS_STATIC_ID]: false,
  });
  await act(async () => {
    await view.getRouter().push('/middle');
  });
  const pushState = vi.spyOn(window.history, 'pushState');
  decode.mockReturnValue({
    [getRouteSlotId('/next')]: 'next',
    [ROUTE_ID]: ['/next', ''],
    [IS_STATIC_ID]: false,
  });
  await act(async () => {
    await callServerRsc('action#test', []);
  });
  expect(window.location.pathname).toBe('/next');
  expect(view.container.textContent).toBe('next');
  expect(pushState).toHaveBeenCalledTimes(1);
});

test('an action response cancels an older navigation before its destination commits', async () => {
  const view = await mount();
  const request = vi.fn<typeof fetch>(async () => new Response('{}'));
  vi.stubGlobal('fetch', request);
  const olderResponse = deferred<Record<string, unknown>>({});
  decode.mockReturnValueOnce(olderResponse.promise);
  let olderNavigation!: Promise<void>;
  await act(async () => {
    olderNavigation = view.getRouter().push('/older');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const signal = request.mock.calls[0]![1]!.signal!;
  expect(signal.aborted).toBe(false);
  const destination = deferred('next');
  const Destination = () => use(destination.promise);
  decode.mockReturnValueOnce({
    [getRouteSlotId('/next')]: <Destination />,
    [ROUTE_ID]: ['/next', ''],
    [IS_STATIC_ID]: false,
  });
  await act(async () => {
    await callServerRsc('action#test', []);
  });
  expect(view.container.textContent).toBe('start');
  expect(window.location.pathname).toBe('/start');
  expect.soft(signal.aborted).toBe(true);
  await act(async () => {
    olderResponse.resolve({
      [getRouteSlotId('/older')]: 'older',
      [ROUTE_ID]: ['/older', ''],
      [IS_STATIC_ID]: false,
    });
    await olderNavigation;
  });
  await act(async () => {
    destination.resolve('next');
  });
  expect(view.container.textContent).toBe('next');
  expect(window.location.pathname).toBe('/next');
});

test('a newer navigation supersedes a suspended action destination', async () => {
  const view = await mount();
  const destination = deferred('next');
  const Destination = () => use(destination.promise);
  decode.mockReturnValueOnce({
    [getRouteSlotId('/next')]: <Destination />,
    [ROUTE_ID]: ['/next', ''],
    [IS_STATIC_ID]: false,
  });
  await act(async () => {
    await callServerRsc('action#test', []);
  });
  expect(view.container.textContent).toBe('start');
  decode.mockReturnValueOnce({
    [getRouteSlotId('/final')]: 'final',
    [ROUTE_ID]: ['/final', ''],
    [IS_STATIC_ID]: false,
  });
  await act(async () => {
    await view.getRouter().push('/final');
  });
  expect(view.container.textContent).toBe('final');
  await act(async () => {
    destination.resolve('next');
  });
  expect(view.container.textContent).toBe('final');
  expect(window.location.pathname).toBe('/final');
});

test('a navigation superseded while loading reports it', async () => {
  const view = await mount();
  const slowResponse = deferred<Record<string, unknown>>({});
  const slowFetched = deferred<void>(undefined);
  decode.mockImplementationOnce(() => {
    slowFetched.resolve();
    return slowResponse.promise;
  });
  decode.mockReturnValueOnce({
    [getRouteSlotId('/fast')]: 'fast',
    [ROUTE_ID]: ['/fast', ''],
    [IS_STATIC_ID]: false,
  });
  const onSlowSuperseded = vi.fn();
  const onFastSuperseded = vi.fn();
  await act(async () => {
    const slow = view.getRouter().push('/slow', {
      unstable_onSuperseded: onSlowSuperseded,
    });
    await slowFetched.promise;
    expect(onSlowSuperseded).not.toHaveBeenCalled();
    const fast = view.getRouter().push('/fast', {
      unstable_onSuperseded: onFastSuperseded,
    });
    slowResponse.resolve({
      [getRouteSlotId('/slow')]: 'slow',
      [ROUTE_ID]: ['/slow', ''],
      [IS_STATIC_ID]: false,
    });
    await Promise.all([slow, fast]);
  });
  expect(view.container.textContent).toBe('fast');
  expect(onSlowSuperseded).toHaveBeenCalledTimes(1);
  expect(onFastSuperseded).not.toHaveBeenCalled();
});

test('a resolved navigation is not cancelled when another starts before it renders', async () => {
  const view = await mount();
  const destination = deferred('next');
  const Destination = () => use(destination.promise);
  decode.mockReturnValueOnce({
    [getRouteSlotId('/next')]: <Destination />,
    [ROUTE_ID]: ['/next', ''],
    [IS_STATIC_ID]: false,
  });
  const onSuperseded = vi.fn();
  await act(async () => {
    await view.getRouter().push('/next', { unstable_onSuperseded: onSuperseded });
  });
  expect(view.container.textContent).toBe('start');
  expect(onSuperseded).not.toHaveBeenCalled();
  decode.mockReturnValueOnce({
    [getRouteSlotId('/final')]: 'final',
    [ROUTE_ID]: ['/final', ''],
    [IS_STATIC_ID]: false,
  });
  await act(async () => {
    await view.getRouter().push('/final');
  });
  expect(onSuperseded).not.toHaveBeenCalled();
  await act(async () => {
    destination.resolve('next');
  });
  expect(view.container.textContent).toBe('final');
  expect(window.location.pathname).toBe('/final');
});

test('a reload does not cancel a navigation that is loading', async () => {
  const view = await mount();
  const slowResponse = deferred<Record<string, unknown>>({});
  const slowFetched = deferred<void>(undefined);
  decode.mockImplementationOnce(() => {
    slowFetched.resolve();
    return slowResponse.promise;
  });
  const onSuperseded = vi.fn();
  await act(async () => {
    const slow = view.getRouter().push('/slow', { unstable_onSuperseded: onSuperseded });
    await slowFetched.promise;
    const reload = view.getRouter().reload();
    slowResponse.resolve({
      [getRouteSlotId('/slow')]: 'slow',
      [ROUTE_ID]: ['/slow', ''],
      [IS_STATIC_ID]: false,
    });
    await Promise.all([slow, reload]);
  });
  expect(view.container.textContent).toBe('slow');
  expect(window.location.pathname).toBe('/slow');
  expect(onSuperseded).not.toHaveBeenCalled();
});

test('a reload does not cancel a resolved navigation before it renders', async () => {
  const view = await mount();
  const destination = deferred('next');
  const Destination = () => use(destination.promise);
  decode.mockReturnValueOnce({
    [getRouteSlotId('/next')]: <Destination />,
    [ROUTE_ID]: ['/next', ''],
    [IS_STATIC_ID]: false,
  });
  await act(async () => {
    await view.getRouter().push('/next');
  });
  expect(view.container.textContent).toBe('start');
  await act(async () => {
    await view.getRouter().reload();
  });
  await act(async () => {
    destination.resolve('next');
  });
  expect(view.container.textContent).toBe('next');
  expect(window.location.pathname).toBe('/next');
});

test('a reload does not restart a pending back navigation', async () => {
  const view = await mount();
  decode.mockReturnValueOnce({
    [getRouteSlotId('/next')]: 'next',
    [ROUTE_ID]: ['/next', ''],
    [IS_STATIC_ID]: false,
  });
  await act(async () => {
    await view.getRouter().push('/next');
  });
  expect(view.container.textContent).toBe('next');
  const startResponse = deferred<Record<string, unknown>>({});
  const startFetched = deferred<void>(undefined);
  decode.mockClear();
  decode.mockImplementationOnce(() => {
    startFetched.resolve();
    return startResponse.promise;
  });
  await act(async () => {
    view.getRouter().back();
    await startFetched.promise;
    await view.getRouter().reload();
    startResponse.resolve({
      [getRouteSlotId('/start')]: 'updated start',
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    });
  });
  expect(view.container.textContent).toBe('updated start');
  expect(decode).toHaveBeenCalledOnce();
});

test('a reload during a hash-only navigation refetches the route', async () => {
  const view = await mount();
  decode.mockClear();
  await act(async () => {
    void view.getRouter().push('/start#details');
    await view.getRouter().reload();
  });
  expect(decode).toHaveBeenCalledOnce();
});

test('a navigation started from unstable_onSuperseded supersedes the newer one', async () => {
  const view = await mount();
  const slowResponse = deferred<Record<string, unknown>>({});
  const slowFetched = deferred<void>(undefined);
  decode.mockImplementationOnce(() => {
    slowFetched.resolve();
    return slowResponse.promise;
  });
  decode.mockReturnValue({
    [getRouteSlotId('/again')]: 'again',
    [ROUTE_ID]: ['/again', ''],
    [IS_STATIC_ID]: false,
  });
  const onFastSuperseded = vi.fn();
  let again!: Promise<void>;
  await act(async () => {
    const slow = view.getRouter().push('/slow', {
      unstable_onSuperseded: () => {
        again = view.getRouter().push('/again');
      },
    });
    await slowFetched.promise;
    const fast = view.getRouter().push('/fast', {
      unstable_onSuperseded: onFastSuperseded,
    });
    slowResponse.resolve({
      [getRouteSlotId('/slow')]: 'slow',
      [ROUTE_ID]: ['/slow', ''],
      [IS_STATIC_ID]: false,
    });
    await Promise.all([slow, fast, again]);
  });
  expect(onFastSuperseded).toHaveBeenCalledTimes(1);
  expect(view.container.textContent).toBe('again');
  expect(window.location.pathname).toBe('/again');
});

test('an HMR refetch cancels a pending navigation without reporting it superseded', async () => {
  Object.defineProperty(import.meta, 'hot', { configurable: true, value: {} });
  try {
    const view = await mount();
    const slowResponse = deferred<Record<string, unknown>>({});
    const slowFetched = deferred<void>(undefined);
    decode
      .mockImplementationOnce(() => {
        slowFetched.resolve();
        return slowResponse.promise;
      })
      .mockReturnValueOnce({
        [getRouteSlotId('/start')]: 'refreshed start',
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      });
    const onSuperseded = vi.fn();
    let slow!: Promise<void>;
    await act(async () => {
      slow = view.getRouter().push('/slow', { unstable_onSuperseded: onSuperseded });
      await slowFetched.promise;
    });
    await act(async () => {
      (
        globalThis as { __WAKU_RSC_RELOAD_LISTENERS__?: (() => void)[] }
      ).__WAKU_RSC_RELOAD_LISTENERS__?.forEach((listener) => listener());
      slowResponse.resolve({
        [getRouteSlotId('/slow')]: 'slow',
        [ROUTE_ID]: ['/slow', ''],
        [IS_STATIC_ID]: false,
      });
      await slow;
    });
    expect(view.container.textContent).toBe('refreshed start');
    expect(onSuperseded).not.toHaveBeenCalled();
  } finally {
    Reflect.deleteProperty(import.meta, 'hot');
  }
});

test('an HMR refetch reloads the page when a failed navigation has not rendered yet', async () => {
  Object.defineProperty(import.meta, 'hot', { configurable: true, value: {} });
  try {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    const view = await mount();
    decode.mockImplementationOnce(() => {
      throw new Error('broken');
    });
    await act(async () => {
      await expect(view.getRouter().push('/broken')).rejects.toThrow('broken');
      expect(view.container.textContent).toBe('start');
      (
        globalThis as { __WAKU_RSC_RELOAD_LISTENERS__?: (() => void)[] }
      ).__WAKU_RSC_RELOAD_LISTENERS__?.forEach((listener) => listener());
    });
    expect(reload).toHaveBeenCalledOnce();
  } finally {
    Reflect.deleteProperty(import.meta, 'hot');
  }
});

test('an HMR refetch reloads the page while a navigation started from a failure is loading', async () => {
  Object.defineProperty(import.meta, 'hot', { configurable: true, value: {} });
  try {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    const view = await mount();
    const fallbackFetched = deferred<void>(undefined);
    decode
      .mockImplementationOnce(() => {
        throw new Error('broken');
      })
      .mockImplementationOnce(() => {
        fallbackFetched.resolve();
        return deferred<Record<string, unknown>>({}).promise;
      });
    await act(async () => {
      await view
        .getRouter()
        .push('/broken')
        .catch(() => {
          void view.getRouter().push('/fallback');
        });
      await fallbackFetched.promise;
      (
        globalThis as { __WAKU_RSC_RELOAD_LISTENERS__?: (() => void)[] }
      ).__WAKU_RSC_RELOAD_LISTENERS__?.forEach((listener) => listener());
    });
    expect(reload).toHaveBeenCalledOnce();
  } finally {
    Reflect.deleteProperty(import.meta, 'hot');
  }
});

test('an HMR refetch keeps a navigation accepted after a failed one', async () => {
  Object.defineProperty(import.meta, 'hot', { configurable: true, value: {} });
  try {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    const view = await mount();
    decode.mockImplementationOnce(() => {
      throw new Error('broken');
    });
    await act(async () => {
      await expect(view.getRouter().push('/broken')).rejects.toThrow('broken');
    });
    expect(view.container.textContent).toContain('broken');
    const next = (text: string) => ({
      [getRouteSlotId('/next')]: text,
      [ROUTE_ID]: ['/next', ''],
      [IS_STATIC_ID]: false,
    });
    decode.mockReturnValueOnce(next('next')).mockReturnValueOnce(next('updated next'));
    await act(async () => {
      await view.getRouter().push('/next');
      expect(view.container.textContent).toContain('broken');
      (
        globalThis as { __WAKU_RSC_RELOAD_LISTENERS__?: (() => void)[] }
      ).__WAKU_RSC_RELOAD_LISTENERS__?.forEach((listener) => listener());
    });
    expect(reload).not.toHaveBeenCalled();
    expect(view.container.textContent).toBe('updated next');
    expect(window.location.pathname).toBe('/next');
  } finally {
    Reflect.deleteProperty(import.meta, 'hot');
  }
});

test('an action delayed by an enhancer navigates relative to the latest committed route', async () => {
  window.history.replaceState({}, '', '/start#section');
  const delayed = deferred(undefined);
  const view = await mount([
    (next) => async (path, params, options) => {
      const result = await next(path, params, options);
      if (options.type === 'call') {
        await delayed.promise;
      }
      return result;
    },
  ]);
  decode.mockReturnValueOnce({
    [getRouteSlotId('/start')]: 'updated start',
    [ROUTE_ID]: ['/start', ''],
    [IS_STATIC_ID]: false,
  });
  let action!: Promise<unknown>;
  await act(async () => {
    action = callServerRsc('action#test', []);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  decode.mockReturnValueOnce({
    [getRouteSlotId('/middle')]: 'middle',
    [ROUTE_ID]: ['/middle', ''],
    [IS_STATIC_ID]: false,
  });
  await act(async () => {
    await view.getRouter().push('/middle');
  });
  expect(view.container.textContent).toBe('middle');
  const pushState = vi.spyOn(window.history, 'pushState');
  await act(async () => {
    delayed.resolve(undefined);
    await action;
  });
  expect(view.container.textContent).toBe('updated start');
  expect(window.location.pathname + window.location.hash).toBe('/start');
  expect(pushState).toHaveBeenCalledTimes(1);
});

test('an enhancer can discard an action response without cancelling navigation', async () => {
  const view = await mount([
    (next) => async (path, params, options) => {
      const result = await next(path, params, options);
      return options.type === 'call' ? { elements: {}, value: result.value } : result;
    },
  ]);
  const response = deferred<Record<string, unknown>>({});
  const request = vi.fn<typeof fetch>(async () => new Response('{}'));
  vi.stubGlobal('fetch', request);
  decode.mockReturnValueOnce(response.promise);
  let navigation!: Promise<void>;
  await act(async () => {
    navigation = view.getRouter().push('/middle');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const signal = request.mock.calls[0]![1]!.signal!;
  decode.mockReturnValueOnce({
    [getRouteSlotId('/next')]: 'next',
    [ROUTE_ID]: ['/next', ''],
    [IS_STATIC_ID]: false,
    _value: 'discarded',
  });
  await act(async () => {
    expect(await callServerRsc('action#test', [])).toBe('discarded');
  });
  expect.soft(signal.aborted).toBe(false);
  await act(async () => {
    response.resolve({
      [getRouteSlotId('/middle')]: 'middle',
      [ROUTE_ID]: ['/middle', ''],
      [IS_STATIC_ID]: false,
    });
    await navigation;
  });
  expect(view.container.textContent).toBe('middle');
  expect(window.location.pathname).toBe('/middle');
});

test('a rejected enhancer response cannot navigate or cancel pending work', async () => {
  const view = await mount([
    (next) => async (path, params, options) => {
      const result = await next(path, params, options);
      if (options.type === 'call') {
        throw new Error('response rejected');
      }
      return result;
    },
  ]);
  const response = deferred<Record<string, unknown>>({});
  const request = vi.fn<typeof fetch>(async () => new Response('{}'));
  vi.stubGlobal('fetch', request);
  decode.mockReturnValueOnce(response.promise);
  let navigation!: Promise<void>;
  await act(async () => {
    navigation = view.getRouter().push('/middle');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const signal = request.mock.calls[0]![1]!.signal!;
  decode.mockReturnValueOnce({
    [getRouteSlotId('/next')]: 'next',
    [ROUTE_ID]: ['/next', ''],
    [IS_STATIC_ID]: false,
  });
  await act(async () => {
    await expect(callServerRsc('action#test', [])).rejects.toThrow('response rejected');
  });
  expect.soft(signal.aborted).toBe(false);
  await act(async () => {
    response.resolve({
      [getRouteSlotId('/middle')]: 'middle',
      [ROUTE_ID]: ['/middle', ''],
      [IS_STATIC_ID]: false,
    });
    await navigation;
  });
  expect(view.container.textContent).toBe('middle');
  expect(window.location.pathname).toBe('/middle');
});

test('a configured enhancer replaces the final destination and action value before Router handles it', async () => {
  const enhance: Unstable_RscEnhancer =
    (next) =>
    async (...args) => {
      if (args[2].type !== 'call') {
        return next(...args);
      }
      const { value } = await next(...args);
      return {
        elements: {
          [getRouteSlotId('/final')]: 'final',
          [ROUTE_ID]: ['/final', ''],
          [IS_STATIC_ID]: false,
        },
        value: String(value) + '-enhanced',
      };
    };
  const view = await mount([enhance]);
  decode.mockReturnValueOnce({
    [getRouteSlotId('/next')]: 'next',
    [ROUTE_ID]: ['/next', ''],
    [IS_STATIC_ID]: false,
    _value: 'returned',
  });
  await act(async () => {
    expect(await callServerRsc('action#test', [])).toBe('returned-enhanced');
  });
  expect(view.container.textContent).toBe('final');
  expect(window.location.pathname).toBe('/final');
  expect(view.errors).not.toHaveBeenCalled();
});

test('a Link renders outside a Root', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const errors = vi.fn();
  const root = createRoot(container, {
    onCaughtError: errors,
    onUncaughtError: errors,
  });
  roots.push(root);
  await act(async () => {
    root.render(<Link to="/somewhere">go</Link>);
  });

  expect(container.querySelector('a')?.getAttribute('href')).toBe('/somewhere');
  expect(errors).not.toHaveBeenCalled();
});

test('an action reports the route it was called from and applies its rerender', async () => {
  window.history.replaceState({}, '', '/start?q=1');
  const view = await mount();
  const request = vi.fn<typeof fetch>(async () => new Response('{}'));
  vi.stubGlobal('fetch', request);
  decode.mockReturnValueOnce({
    [getRouteSlotId('/start')]: 'refreshed start',
    [ROUTE_ID]: ['/start', 'q=1'],
    [IS_STATIC_ID]: false,
    [IS_ORIGIN_ID]: true,
    [ETAGS_ID]: { [getRouteSlotId('/start')]: 'v1' },
    _value: 'done',
  });

  await act(async () => {
    expect(await callServerRsc('action#test', [])).toBe('done');
  });

  expect(new Headers(request.mock.lastCall![1]?.headers).get(ACTION_LOCATION_HEADER)).toBe(
    '/start?q=1',
  );
  expect(view.container.textContent).toBe('refreshed start');
  expect(window.location.pathname).toBe('/start');

  decode.mockReturnValueOnce({ _value: 'again' });
  await act(async () => {
    await callServerRsc('action#test', []);
  });
  expect(new Headers(request.mock.lastCall![1]?.headers).get(ETAGS_HEADER)).toBe(
    JSON.stringify({ [getRouteSlotId('/start')]: 'v1' }),
  );
  expect(view.errors).not.toHaveBeenCalled();
});

test('a rerender of the route an action came from is dropped once the user left it', async () => {
  const delayed = deferred(undefined);
  const view = await mount([
    (next) => async (path, params, options) => {
      const result = await next(path, params, options);
      if (options.type === 'call') {
        await delayed.promise;
      }
      return result;
    },
  ]);
  decode.mockReturnValueOnce({
    [getRouteSlotId('/start')]: 'refreshed start',
    [ROUTE_ID]: ['/start', ''],
    [IS_STATIC_ID]: false,
    [IS_ORIGIN_ID]: true,
    _value: 'done',
  });
  let action!: Promise<unknown>;
  await act(async () => {
    action = callServerRsc('action#test', []);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  decode.mockReturnValueOnce({
    [getRouteSlotId('/next')]: 'next',
    [ROUTE_ID]: ['/next', ''],
    [IS_STATIC_ID]: false,
  });
  await act(async () => {
    await view.getRouter().push('/next');
  });
  expect(view.container.textContent).toBe('next');

  await act(async () => {
    delayed.resolve(undefined);
    expect(await action).toBe('done');
  });

  expect(view.container.textContent).toBe('next');
  expect(window.location.pathname).toBe('/next');
  expect(view.errors).not.toHaveBeenCalled();
});

test('a stale action rerender is dropped while Suspense hides the Router', async () => {
  let router!: ReturnType<typeof useRouter>;
  const Probe = () => {
    const current = useRouter();
    useEffect(() => {
      router = current;
    });
    return <Children />;
  };
  decode.mockReturnValueOnce({
    root: <Probe />,
    [getRouteSlotId('/start')]: 'start',
    [ROUTE_ID]: ['/start', ''],
    [IS_STATIC_ID]: false,
  });
  const container = document.createElement('div');
  document.body.append(container);
  const errors = vi.fn();
  const root = createRoot(container, {
    onCaughtError: errors,
    onUncaughtError: errors,
  });
  roots.push(root);
  const pause = deferred(undefined);
  let hidden = false;
  const Gate = () => {
    if (hidden) {
      use(pause.promise);
    }
    return null;
  };
  const render = () =>
    root.render(
      <Suspense fallback={<div data-fallback>pending</div>}>
        <Gate />
        <Router />
      </Suspense>,
    );
  await act(async () => render());
  expect(container.textContent).toBe('start');
  const response = deferred<Record<string, unknown>>({});
  decode.mockReturnValueOnce(response.promise);
  let action!: Promise<unknown>;
  await act(async () => {
    action = callServerRsc('action#test', []);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  decode.mockReturnValueOnce({
    [getRouteSlotId('/next')]: 'next',
    [ROUTE_ID]: ['/next', ''],
    [IS_STATIC_ID]: false,
  });
  await act(async () => {
    await router.push('/next');
  });
  expect(container.textContent).toBe('next');
  await act(async () => {
    hidden = true;
    render();
  });
  expect(container.querySelector('[data-fallback]')?.textContent).toBe('pending');
  await act(async () => {
    response.resolve({
      [getRouteSlotId('/start')]: 'stale start',
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
      [IS_ORIGIN_ID]: true,
      _value: 'done',
    });
    expect(await action).toBe('done');
  });
  await act(async () => {
    hidden = false;
    pause.resolve(undefined);
    render();
  });
  expect(container.textContent).toBe('next');
  expect(window.location.pathname).toBe('/next');
  expect(errors).not.toHaveBeenCalled();
});

test('a rerender of the route an action came from is dropped over a navigation it holds back', async () => {
  const view = await mount();
  const response = deferred<Record<string, unknown>>({});
  decode.mockReturnValueOnce(response.promise);
  let action!: Promise<unknown>;
  await act(async () => {
    startTransition(async () => {
      action = callServerRsc('action#test', []);
      await action;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  decode.mockReturnValueOnce({
    [getRouteSlotId('/middle')]: 'middle',
    [ROUTE_ID]: ['/middle', ''],
    [IS_STATIC_ID]: false,
  });
  await act(async () => {
    await view.getRouter().push('/middle');
  });
  expect(view.container.textContent).toBe('start');
  await act(async () => {
    response.resolve({
      [getRouteSlotId('/start')]: 'refreshed start',
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
      [IS_ORIGIN_ID]: true,
      _value: 'returned',
    });
    expect(await action).toBe('returned');
  });
  expect(view.container.textContent).toBe('middle');
  expect(window.location.pathname).toBe('/middle');
  expect(view.errors).not.toHaveBeenCalled();
});

test('an action keeps the headers of a request an inner enhancer builds', async () => {
  let sent: Headers | undefined;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    sent = new Request(input, init).headers;
    return new Response('{}');
  });
  await mount([
    (next) => (path, params, options) =>
      next(path, params, {
        ...options,
        fetch: (input, init) =>
          options.fetch(new Request(new URL(String(input), window.location.href), init)),
      }),
  ]);
  decode.mockReturnValueOnce({ _value: 'done' });

  await act(async () => {
    await callServerRsc('action#test', []);
  });

  expect(sent?.get(ACTION_LOCATION_HEADER)).toBe('/start');
  expect(sent?.has(ETAGS_HEADER)).toBe(true);
});

test('an origin rerender is dropped while its action holds a hash navigation pending', async () => {
  const view = await mount();
  const response = deferred<Record<string, unknown>>({});
  decode.mockReturnValueOnce(response.promise);
  let action!: Promise<unknown>;
  await act(async () => {
    startTransition(async () => {
      action = callServerRsc('action#test', []);
      await action;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => {
    await view.getRouter().push('/start#details');
  });

  await act(async () => {
    response.resolve({
      [getRouteSlotId('/start')]: 'refreshed start',
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
      [IS_ORIGIN_ID]: true,
      _value: 'returned',
    });
    expect(await action).toBe('returned');
  });

  expect(view.container.textContent).toBe('start');
  expect(window.location.hash).toBe('#details');
  expect(view.errors).not.toHaveBeenCalled();
});

test('same-route and partial responses leave History API changes alone', async () => {
  const view = await mount();
  decode.mockReturnValueOnce({
    [getRouteSlotId('/start')]: 'filtered start',
    [ROUTE_ID]: ['/start', 'filter=1'],
    [IS_STATIC_ID]: false,
  });
  await act(async () => {
    await view.getRouter().replace('/start?filter=1');
  });
  expect(view.container.textContent).toBe('filtered start');
  window.history.replaceState(window.history.state, '', '/start?filter=1&tab=b');

  decode.mockReturnValueOnce({
    [getRouteSlotId('/start')]: 'refreshed start',
    [ROUTE_ID]: ['/start', 'filter=1'],
    [IS_STATIC_ID]: false,
    [IS_ORIGIN_ID]: true,
    _value: 'done',
  });
  await act(async () => {
    expect(await callServerRsc('action#test', [])).toBe('done');
  });
  expect(view.container.textContent).toBe('refreshed start');
  expect(window.location.search).toBe('?filter=1&tab=b');

  window.history.replaceState(window.history.state, '', '/start?filter=1&tab=c');
  decode.mockReturnValueOnce({ unrelated: 'x', _value: 'again' });
  await act(async () => {
    expect(await callServerRsc('action#test', [])).toBe('again');
  });
  expect(window.location.search).toBe('?filter=1&tab=c');
  expect(view.errors).not.toHaveBeenCalled();
});

test('a same-route response leaves a History API change made while it renders', async () => {
  const view = await mount();
  const refreshed = deferred('refreshed start');
  const Refreshed = () => use(refreshed.promise);
  decode.mockReturnValueOnce({
    [getRouteSlotId('/start')]: <Refreshed />,
    [ROUTE_ID]: ['/start', ''],
    [IS_STATIC_ID]: false,
    [IS_ORIGIN_ID]: true,
    _value: 'done',
  });
  await act(async () => {
    expect(await callServerRsc('action#test', [])).toBe('done');
  });
  expect(view.container.textContent).toBe('start');

  window.history.replaceState(window.history.state, '', '/start?tab=b');
  await act(async () => {
    refreshed.resolve('refreshed start');
  });
  expect(view.container.textContent).toBe('refreshed start');
  expect(window.location.search).toBe('?tab=b');
  expect(view.errors).not.toHaveBeenCalled();
});

const account = (owner: string) => ({
  [getRouteSlotId('/account')]: 'account of ' + owner,
  [ROUTE_ID]: ['/account', ''],
  [IS_STATIC_ID]: false,
});

test('a navigation fetches a route again when a server function call follows its prefetch', async () => {
  const app = await mount();
  decode.mockReturnValueOnce(account('alice'));
  await act(async () => {
    app.getRouter().prefetch('/account');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  decode.mockReturnValueOnce({ _value: 'signed out' });
  await act(async () => {
    expect(await callServerRsc('auth#signOut', [])).toBe('signed out');
  });
  decode.mockReturnValueOnce(account('nobody'));
  await act(async () => {
    await app.getRouter().push('/account');
  });

  expect(app.container.textContent).toBe('account of nobody');
});

test('a navigation fetches a route again when a failed server function call follows its prefetch', async () => {
  const app = await mount();
  decode.mockReturnValueOnce(account('alice'));
  await act(async () => {
    app.getRouter().prefetch('/account');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  decode.mockImplementationOnce(() => {
    throw new Error('offline');
  });
  await act(async () => {
    await expect(callServerRsc('auth#signOut', [])).rejects.toThrow('offline');
  });
  decode.mockReturnValueOnce(account('nobody'));
  await act(async () => {
    await app.getRouter().push('/account');
  });

  expect(app.container.textContent).toBe('account of nobody');
});
