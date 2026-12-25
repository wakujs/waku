// @vitest-environment happy-dom

import { StrictMode, act, createContext, use, useContext, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { preloadModule } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expectType } from 'ts-expect';
import type { TypeEqual } from 'ts-expect';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { ETAGS_ID, IMMUTABLE_ETAG } from '../src/lib/utils-isomorphic/etags.js';
import type { Etags } from '../src/lib/utils-isomorphic/etags.js';
import {
  INTERNAL_ServerRoot,
  createBuildIdMismatchForTest,
} from '../src/minimal/client-runtime.js';
import {
  adoptElements,
  collectEtags,
  isImmutableElement,
} from '../src/minimal/client-utils/element-etags.js';
import {
  Children_UNSTABLE as Children,
  Root_UNSTABLE as Root,
  Slot_UNSTABLE as Slot,
  useElementsPromise_UNSTABLE as useElementsPromise,
  useFetchRsc_UNSTABLE as useFetchRsc,
  useMergeElements_UNSTABLE as useMergeElements,
} from '../src/minimal/client.js';
import { unstable_createRouteHref } from '../src/router/base-types.js';
import { getRouterCacheForTest } from '../src/router/client-core-utils/caches.js';
import { RouterHostContext, useRouterHost } from '../src/router/client-core-utils/host.js';
import type { RouterHost } from '../src/router/client-core-utils/host.js';
import { PREFETCH_LIMIT_FOR_TEST } from '../src/router/client-core-utils/prefetch-cache.js';
import {
  unstable_encodeRoutePath,
  unstable_encodeSliceId,
  unstable_getRouteSlotId,
  unstable_getSliceSlotId,
  unstable_parseRoute,
} from '../src/router/client-core.js';
import { RouterContext } from '../src/router/client-utils/router-context.js';
import type { ChangeRoute } from '../src/router/client-utils/router-context.js';
import {
  ErrorBoundary,
  INTERNAL_ServerRouter,
  Link,
  Router,
  Slice,
  useNavigationStatus_UNSTABLE as useNavigationStatus,
  useParams_UNSTABLE as useParams,
  useRouter,
  useSearch_UNSTABLE as useSearch,
  useSetSearch_UNSTABLE as useSetSearch,
} from '../src/router/client.js';
import {
  HAS404_ID,
  IS_STATIC_ID,
  ROUTE_ID,
  decodeRoutePath,
} from '../src/router/isomorphic-utils/router-protocol.js';

const spyPrefetchRoute = () =>
  vi.spyOn(routerCache(), 'prefetchRoute').mockImplementation(() => {});

const postsSearchCodec = {
  parse: (query: string) => ({
    tab: new URLSearchParams(query).get('tab') ?? '',
  }),
  serialize: (search: { tab: string }) => new URLSearchParams({ tab: search.tab }).toString(),
} as const;

const post = unstable_createRouteHref({
  path: '/posts/[slug]',
  search: postsSearchCodec,
});

type ElementsMap = Record<string, unknown>;
type RouterApi = ReturnType<typeof useRouter>;
type IntersectionObserverMockInstance = IntersectionObserver & {
  callback: IntersectionObserverCallback;
};

// Hoisted so the `vi.mock` factory can read it. `elements` is the initial
// elements a mocked Root seeds; `inner` is the shared, configurable RSC
// request mock tests observe. Each mocked Root keeps its OWN elements state
// (see the factory), so independent Roots behave independently like the real
// client.
const testHoisted = vi.hoisted(() => ({
  elements: {} as Record<string, unknown>,
  inner: null as ((...args: unknown[]) => Promise<Record<string, unknown>>) | null,
  prefetch: vi.fn(async (..._args: unknown[]): Promise<Record<string, unknown>> => ({})),
  mergeTypes: [] as Array<'sync' | 'async' | 'swr'>,
  instantMerges: [] as Array<{
    pin: (key: string | symbol) => boolean;
    base?: Record<string | symbol, unknown>;
    overlay?: Record<string | symbol, unknown>;
  }>,
  useMergeInstantElements:
    null as unknown as typeof import('../src/router/client-utils/instant-elements.js').useMergeInstantElements,
  onMerge: null as (() => void) | null,
  // a Root's stable fetch; each test gets a new one, and so a new router cache
  fetchRsc: null as unknown as ReturnType<typeof vi.fn>,
  newFetchRsc: null as unknown as () => void,
  // the RSC enhancers the mocked Roots registered, newest Root last
  enhancerCount: null as unknown as () => number,
  clearEnhancers: null as unknown as () => void,
  emitActionElements: null as unknown as (elements: Record<string, unknown>) => Promise<unknown>,
}));

const createDeferred = <T,>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const resolvedThenable = <T,>(value: T): Promise<T> =>
  Object.assign(Promise.resolve(value), {
    status: 'fulfilled' as const,
    value,
  });

// A real route response carries its ROUTE_ID and route slot; tests that only
// configure content (or nothing) get those defaulted from the request so the
// derived route can follow the navigation.
const withRouteMeta = (
  result: unknown,
  rscPath: string,
  rscParams: unknown,
): Record<string, unknown> => {
  if (!result || typeof result !== 'object') {
    return {};
  }
  const data = result as Record<string, unknown>;
  if (ROUTE_ID in data || !rscPath.startsWith('R/')) {
    return data;
  }
  const routePath = decodeRoutePath(rscPath);
  const query = rscParams instanceof URLSearchParams ? (rscParams.get('query') ?? '') : '';
  // Inject only the route metadata; the route slot itself comes from the
  // initial elements or the configured response.
  return { ...data, [ROUTE_ID]: [routePath, query] };
};

// Per-root elements state, wired to each mocked Root through context so a
// refetch or merge targets the Root that made it (see the factory).
type RootStore = {
  applyCustom: (update: (prev: Promise<ElementsMap>) => Promise<ElementsMap>) => void;
  applySync: (data: Record<string, unknown>) => void;
  applyAsync: (data: Promise<Record<string, unknown>>) => void;
  applySwr: (
    result: Record<string, unknown>,
    overlay: Record<string, unknown> | undefined,
    pin: (key: string | symbol) => boolean,
  ) => void;
};
type RefetchInner = (
  rscPath: string,
  rscParams?: unknown,
  options?: {
    signal?: AbortSignal;
    unstable_base?: Record<string, unknown>;
  },
) => Promise<Record<string, unknown>>;
type MockedRefetch = ReturnType<typeof vi.fn<RefetchInner>>;
const prefetchRsc = testHoisted.prefetch as unknown as MockedRefetch;

const currentFetch = () => testHoisted.fetchRsc;
const routerCache = () =>
  getRouterCacheForTest(currentFetch() as unknown as Parameters<typeof getRouterCacheForTest>[0]);
const slices = () => routerCache().slices;

// Install a test-provided refetch as the shared inner mock the mocked Roots
// wrap. Returns it so the test keeps configuring/inspecting it.
const installRefetch = (inner: MockedRefetch) => {
  testHoisted.inner = inner as unknown as typeof testHoisted.inner;
  return inner;
};

const getRefetchMock = (): MockedRefetch => {
  if (!testHoisted.inner) {
    throw new Error('refetch mock not initialized');
  }
  return testHoisted.inner as unknown as MockedRefetch;
};

const getIntersectionObserverMockInstance = () => {
  const ctor = globalThis.IntersectionObserver as unknown as {
    mock?: {
      results?: Array<{
        type: string;
        value: IntersectionObserverMockInstance;
      }>;
    };
  };
  const results = ctor.mock?.results;
  if (!results) {
    throw new Error('IntersectionObserver constructor was not mocked');
  }
  for (let index = results.length - 1; index >= 0; index -= 1) {
    const result = results[index];
    if (result?.type === 'return') {
      return result.value;
    }
  }
  throw new Error('IntersectionObserver was not constructed');
};

vi.mock('react-dom', async () => {
  const actual = await vi.importActual<typeof import('react-dom')>('react-dom');
  return {
    ...actual,
    preloadModule: vi.fn(),
  };
});

vi.mock('react-server-dom-webpack/client', () => ({
  default: {
    createFromFetch: vi.fn(async (responsePromise: Promise<Response>) => {
      await responsePromise;
      return {};
    }),
    encodeReply: vi.fn(async () => ''),
    createTemporaryReferenceSet: vi.fn(() => new Map()),
  },
}));

vi.mock('../src/minimal/client-runtime.js', async () => {
  const actual = await vi.importActual<typeof import('../src/minimal/client-runtime.js')>(
    '../src/minimal/client-runtime.js',
  );
  const React = await vi.importActual<typeof import('react')>('react');
  const { adoptElements } = await vi.importActual<
    typeof import('../src/minimal/client-utils/element-etags.js')
  >('../src/minimal/client-utils/element-etags.js');

  const makeThenable = (value: Record<string, unknown>) =>
    Object.assign(Promise.resolve(value), {
      status: 'fulfilled' as const,
      value,
    });

  // A merge result is cached per (prev, data), so React rebasing the updater
  // re-runs it idempotently.
  const chainMergeCache = new WeakMap<object, WeakMap<object, Promise<Record<string, unknown>>>>();
  const chainMerge = (
    prev: Promise<Record<string, unknown>>,
    data: Record<string, unknown> | Promise<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> => {
    let byData = chainMergeCache.get(prev);
    if (!byData) {
      byData = new WeakMap();
      chainMergeCache.set(prev, byData);
    }
    let result = byData.get(data);
    if (!result) {
      const prevValue =
        (prev as { status?: string }).status === 'fulfilled'
          ? (prev as unknown as { value: Record<string, unknown> }).value
          : undefined;
      result =
        prevValue && !('then' in data)
          ? makeThenable(actual.combineElements(prevValue, data))
          : Promise.all([prev, data]).then(([a, b]) => actual.combineElements(a, b));
      byData.set(data, result);
    }
    return result;
  };

  const chainSwrCache = new WeakMap<object, WeakMap<object, Promise<Record<string, unknown>>>>();
  const chainSwr = (
    prev: Promise<Record<string, unknown>>,
    result: Record<string, unknown>,
    overlay: Record<string, unknown> | undefined,
    pin: (key: string | symbol) => boolean,
  ): Promise<Record<string, unknown>> => {
    let byResult = chainSwrCache.get(prev);
    if (!byResult) {
      byResult = new WeakMap();
      chainSwrCache.set(prev, byResult);
    }
    let merged = byResult.get(result);
    if (!merged) {
      merged = Promise.resolve(prev).then((prevRes) =>
        actual.combineElements(prevRes, result, {
          filter: (key) => !(key in prevRes) || (!!overlay && key in overlay) || !pin(key),
        }),
      );
      byResult.set(result, merged);
    }
    return merged;
  };

  // Each mocked Root provides its own store through this context, so a refetch
  // or merge from within a Root targets that Root's elements state.
  const StoreContext = React.createContext<RootStore | null>(null);

  const StatefulRoot = (props: { children?: ReactNode; rscEnhancers?: readonly Enhance[] }) => {
    const [pipeline] = React.useState(() => [...(props.rscEnhancers ?? [])]);
    React.useLayoutEffect(() => {
      pipelines.push(pipeline);
      return () => {
        const index = pipelines.indexOf(pipeline);
        if (index !== -1) {
          pipelines.splice(index, 1);
        }
      };
    }, [pipeline]);
    const valueRef = React.useRef<Record<string, unknown>>(undefined);
    if (!valueRef.current) {
      valueRef.current = adoptElements({
        root: React.createElement(actual.Children),
        ...testHoisted.elements,
      });
    }
    const [elements, setElements] = React.useState<Promise<Record<string, unknown>>>(() =>
      makeThenable(valueRef.current!),
    );
    const storeRef = React.useRef<RootStore>(undefined);
    if (!storeRef.current) {
      storeRef.current = {
        applyCustom: (update) => {
          testHoisted.onMerge?.();
          const results = new WeakMap<Promise<ElementsMap>, Promise<ElementsMap>>();
          setElements((prev) => {
            let result = results.get(prev);
            if (!result) {
              result = update(prev);
              results.set(prev, result);
            }
            return result;
          });
        },
        applySync: (data) => {
          testHoisted.onMerge?.();
          testHoisted.mergeTypes.push('sync');
          setElements((prev) => chainMerge(prev, data));
        },
        // eager merge of a pending fetch: elements suspend until it resolves,
        // like the real client, so a transition stays pending across the fetch
        applyAsync: (dataPromise) => {
          testHoisted.mergeTypes.push('async');
          setElements((prev) => chainMerge(prev, dataPromise));
        },
        applySwr: (result, overlay, pin) => {
          testHoisted.mergeTypes.push('swr');
          setElements((prev) => chainSwr(prev, result, overlay, pin));
        },
      };
    }
    // A boundary so a merge that suspends (pending fetch) shows a fallback
    // instead of crashing on a non-transition update; the real app supplies its
    // own boundaries.
    return React.createElement(
      StoreContext.Provider,
      { value: storeRef.current },
      React.createElement(
        React.Suspense,
        { fallback: null },
        actual.INTERNAL_ServerRoot({
          elementsPromise: elements,
          children: props.children,
        }),
      ),
    );
  };

  const noopMergeElements = async (
    data: Record<string, unknown> | Promise<Record<string, unknown>>,
  ) => data;
  const mergeByStore = new WeakMap<object, ReturnType<typeof actual.useMergeElements>>();
  const useMockMergeElements = () => {
    const store = React.use(StoreContext);
    let fn = store && mergeByStore.get(store);
    if (!fn) {
      fn = (data, merge) => {
        const dataPromise = Promise.resolve(data);
        if (merge) {
          testHoisted.mergeTypes.push(data instanceof Promise || 'then' in data ? 'async' : 'sync');
          store?.applyCustom((prev) =>
            merge(
              prev,
              dataPromise.catch(() => ({})),
            ),
          );
        } else if (data instanceof Promise || 'then' in data) {
          store?.applyAsync(dataPromise.catch(() => ({})));
        } else {
          store?.applySync(data);
        }
        return dataPromise;
      };
      if (store) {
        mergeByStore.set(store, fn);
      }
    }
    return fn;
  };

  testHoisted.useMergeInstantElements = function useMockMergeInstantElements() {
    const store = React.use(StoreContext);
    return React.useCallback(
      (response, pin, base, overlay) => {
        testHoisted.instantMerges.push({
          pin,
          ...(base ? { base } : {}),
          ...(overlay ? { overlay } : {}),
        });
        if (overlay) {
          store?.applySync(overlay);
        }
        void response.then(
          (result) => store?.applySwr(result, overlay, pin),
          () => {},
        );
        return response;
      },
      [store],
    );
  };

  const rejectOnAbort = <T,>(promise: Promise<T>, signal?: AbortSignal) => {
    if (!signal) {
      return promise;
    }
    if (signal.aborted) {
      return Promise.reject(signal.reason);
    }
    return new Promise<T>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
  };

  const fetchRscImpl = (
    rscPath: string,
    rscParams?: unknown,
    options?: {
      signal?: AbortSignal;
      unstable_base?: Record<string, unknown>;
    },
  ) => {
    const hasOptions = options && Reflect.ownKeys(options).length;
    const rest =
      !hasOptions && rscParams === undefined
        ? []
        : !hasOptions
          ? [rscParams]
          : [rscParams, options];
    const requested = Promise.resolve(
      (!options?.signal && rscPath.startsWith('R/') ? testHoisted.prefetch : testHoisted.inner!)(
        rscPath,
        ...rest,
      ),
    );
    const data = rejectOnAbort(requested, options?.signal);
    return data.then((result) => adoptElements(withRouteMeta(result, rscPath, rscParams)));
  };
  testHoisted.newFetchRsc = () => {
    testHoisted.fetchRsc = vi.fn(fetchRscImpl);
  };
  testHoisted.newFetchRsc();

  type Enhance = (next: Request) => Request;
  type Request = (
    rscPath: string,
    rscParams: unknown,
    options: { type: 'rsc' | 'call'; fetch: typeof fetch },
  ) => Promise<{ elements: Record<string, unknown>; value?: unknown }>;
  const pipelines: Enhance[][] = [];
  testHoisted.enhancerCount = () =>
    pipelines.reduce((count, pipeline) => count + pipeline.length, 0);
  testHoisted.clearEnhancers = () => {
    pipelines.length = 0;
  };
  testHoisted.emitActionElements = (elements) => {
    let request: Request = async () => ({ elements });
    for (const enhance of pipelines.at(-1) ?? []) {
      request = enhance(request);
    }
    return request('F/action', [], { type: 'call', fetch: globalThis.fetch });
  };

  return {
    ...actual,
    Root: vi.fn((props: Parameters<typeof actual.Root>[0]) =>
      React.createElement(StatefulRoot, props),
    ),
    useMergeElements: () => useMockMergeElements() ?? noopMergeElements,
    useFetchRsc: () => testHoisted.fetchRsc as unknown as ReturnType<typeof actual.useFetchRsc>,
  };
});

vi.mock('../src/router/client-utils/instant-elements.js', () => ({
  useMergeInstantElements: () => testHoisted.useMergeInstantElements(),
}));

const renderApp = async (element: ReactElement) => {
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  return {
    container,
    unmount: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
};

const stubScrollY = (value: number) => {
  const descriptor = Object.getOwnPropertyDescriptor(window, 'scrollY');
  Object.defineProperty(window, 'scrollY', { configurable: true, value });
  return () => {
    if (descriptor) {
      Object.defineProperty(window, 'scrollY', descriptor);
    } else {
      Reflect.deleteProperty(window, 'scrollY');
    }
  };
};

const flush = async () => {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve));
  });
  // one more round so effect-driven updates (e.g. a boundary reset after a
  // followed commit) also land
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve));
  });
};

// flushing a fixed number of times makes a test depend on how fast the machine
// schedules; wait for the state the assertion is about instead

const renderRouter = async (props: Parameters<typeof Router>[0], elements: ElementsMap) => {
  testHoisted.elements = elements;
  return renderApp(<Router {...(props || {})} />);
};

const renderRouterInStrictMode = async (
  props: Parameters<typeof Router>[0],
  elements: ElementsMap,
) => {
  testHoisted.elements = elements;
  return renderApp(
    <StrictMode>
      <Router {...(props || {})} />
    </StrictMode>,
  );
};

const renderWithMinimalRoot = (element: ReactElement, elements: ElementsMap) => {
  testHoisted.elements = elements;
  return renderApp(<Root initialRscPath="">{element}</Root>);
};

beforeAll(async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubEnv('WAKU_CONFIG_BASE_PATH', '/');
});

afterAll(() => {
  delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  vi.unstubAllEnvs();
});

beforeEach(() => {
  window.history.replaceState({}, '', '/start');

  delete (globalThis as Record<string, unknown>).__WAKU_PREFETCHED__;
  testHoisted.elements = {};
  testHoisted.mergeTypes.length = 0;
  testHoisted.instantMerges.length = 0;
  testHoisted.onMerge = null;
  // Fresh shared request mock per test. The mocked fetch wraps it, so its
  // implementation must stay intact (do not mockReset it).
  testHoisted.inner = vi.fn(async () => ({}));
  vi.mocked(preloadModule).mockClear();
  prefetchRsc.mockReset();
  // A prefetch returns the decoded Promise<Elements>; default to an empty
  // shell so prefetchRoute's cache wiring has a promise to track.
  prefetchRsc.mockReturnValue(resolvedThenable({}));
  vi.mocked(Root).mockClear();
  testHoisted.clearEnhancers();
  testHoisted.newFetchRsc();

  const IntersectionObserverMock = vi.fn(function (callback: IntersectionObserverCallback) {
    const observe = vi.fn<(target: Element) => void>();
    const disconnect = vi.fn();
    const unobserve = vi.fn<(target: Element) => void>();
    const takeRecords = vi.fn<() => IntersectionObserverEntry[]>(() => []);
    const instance: IntersectionObserverMockInstance = {
      root: null,
      rootMargin: '',
      thresholds: [],
      callback,
      observe,
      disconnect,
      unobserve,
      takeRecords,
      scrollMargin: '',
    };
    return instance;
  });

  Object.defineProperty(globalThis, 'IntersectionObserver', {
    configurable: true,
    writable: true,
    value: IntersectionObserverMock,
  });

  delete (globalThis as Record<string, unknown>).__WAKU_ROUTER_PREFETCH__;
});

afterEach(() => {
  const prefetch = routerCache().prefetchRoute as { mockRestore?: () => void };
  prefetch.mockRestore?.();
  sessionStorage.clear();
  vi.clearAllMocks();
});

describe('router navigation method path typing', () => {
  test('prefetch, push, and replace accept raw and factory hrefs', () => {
    type PrefetchArg = Parameters<RouterApi['prefetch']>[0];
    type PushArg = Parameters<RouterApi['push']>[0];
    expectType<TypeEqual<PrefetchArg, PushArg>>(true);
    expectType<TypeEqual<PrefetchArg, Parameters<RouterApi['replace']>[0]>>(true);

    // Type-level assertions; the closure is never invoked.
    const assertTypes = (router: RouterApi) => {
      void router.prefetch('/x');
      void router.push('/x');
      void router.replace('/x');
      void router.prefetch(post({ params: { slug: 'a' } }));
      void router.push(post({ params: { slug: 'a' } }));
      void router.replace(post({ params: { slug: 'a' } }));
      // @ts-expect-error navigation consumes href strings, not structured targets
      void router.push({ to: '/posts/[slug]', params: { slug: 'a' } });
    };
    expect(typeof assertTypes).toBe('function');
  });
});

describe('router/client utilities', () => {
  test('local descriptors select independent codecs for the same path', async () => {
    const descriptor = {
      path: post.path,
      searchCodec: {
        parse: (query: string) => ({
          count: Number(new URLSearchParams(query).get('count')),
        }),
        serialize: (search: { count: number }) => `count=${search.count}`,
      },
    };
    const Probe = () => {
      const first = useSearch(post);
      const second = useSearch(descriptor);
      return (
        <p>
          {first?.tab}:{second?.count}
        </p>
      );
    };
    const view = await renderApp(
      <RouterHostContext
        value={{
          route: { path: '/posts/a', query: 'tab=comments&count=2', hash: '' },
          navigate: vi.fn(async () => {}),
        }}
      >
        <Probe />
      </RouterHostContext>,
    );
    expect(view.container.textContent).toBe('comments:2');
    view.unmount();
  });

  test('local codec parser errors reach the render boundary', async () => {
    const descriptor = {
      path: post.path,
      searchCodec: {
        parse: (): { tab: string } => {
          throw new Error('Invalid tab');
        },
        serialize: postsSearchCodec.serialize,
      },
    };
    const Probe = () => {
      useSearch(descriptor);
      return null;
    };
    await expect(
      renderApp(
        <RouterHostContext
          value={{
            route: { path: '/posts/a', query: 'tab=invalid', hash: '' },
            navigate: vi.fn(async () => {}),
          }}
        >
          <Probe />
        </RouterHostContext>,
      ),
    ).rejects.toThrow('Invalid tab');
  });

  test('local codec serializer errors prevent search navigation', async () => {
    const navigate = vi.fn(async () => {});
    const descriptor = {
      path: post.path,
      searchCodec: {
        parse: postsSearchCodec.parse,
        serialize: (search: { tab: string }) => {
          if (search.tab !== 'comments') {
            throw new Error('Invalid tab');
          }
          return postsSearchCodec.serialize(search);
        },
      },
    };
    let setSearch: ReturnType<typeof useSetSearch<string, { tab: string }>> | undefined;
    const Probe = () => {
      setSearch = useSetSearch(descriptor);
      return null;
    };
    const view = await renderApp(
      <RouterHostContext
        value={{
          route: { path: '/posts/a', query: 'tab=comments', hash: '' },
          navigate,
        }}
      >
        <Probe />
      </RouterHostContext>,
    );
    await expect(setSearch!({ tab: 'invalid' })).rejects.toThrow('Invalid tab');
    expect(navigate).not.toHaveBeenCalled();
    view.unmount();
  });

  test('parses route path/query/hash and canonicalizes path from pathname', () => {
    const route = unstable_parseRoute(new URL('http://localhost/foo/index.html?count=2#hash'));
    expect(route).toEqual({
      path: '/foo',
      query: 'count=2',
      hash: '#hash',
    });

    const route2 = unstable_parseRoute(new URL('http://localhost/bar/?q=1'));
    expect(route2).toEqual({
      path: '/bar',
      query: 'q=1',
      hash: '',
    });

    const route3 = unstable_parseRoute(new URL('http://localhost/baz/?q=1'));
    expect(route3).toEqual({
      path: '/baz',
      query: 'q=1',
      hash: '',
    });
  });

  test('ErrorBoundary renders fallback for Error and non-Error values', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ThrowError = () => {
      throw new Error('boom');
    };
    const ThrowString = () => {
      throw 'boom-string';
    };
    try {
      // Hoisted tags outlive the render that made them, so the head starts
      // empty or these assertions would pass on an earlier test's leftovers.
      document.head.replaceChildren();
      const first = await renderApp(
        <ErrorBoundary>
          <ThrowError />
        </ErrorBoundary>,
      );
      expect(first.container.textContent).toContain('Caught an unexpected error');
      expect(first.container.textContent).toContain('Error: boom');
      // The fallback renders its own document, so it carries these itself.
      expect(document.head.querySelector('meta[charset]')).not.toBeNull();
      expect(document.head.querySelector('meta[name="viewport"]')).not.toBeNull();
      first.unmount();

      const second = await renderApp(
        <ErrorBoundary>
          <ThrowString />
        </ErrorBoundary>,
      );
      expect(second.container.textContent).toContain('Error: boom-string');
      second.unmount();
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});

describe('useRouter + Link with context', () => {
  const PrefetchOnViewToggleLink = () => {
    const [prefetchOnView, setPrefetchOnView] = useState<Record<string, never> | undefined>(
      undefined,
    );
    return (
      <>
        <button data-testid="enable-prefetch-on-view" onClick={() => setPrefetchOnView({})} />
        <Link to="/next" {...(prefetchOnView ? { unstable_prefetchOnView: prefetchOnView } : {})}>
          next
        </Link>
      </>
    );
  };

  test('throws without RouterContext', async () => {
    const UseRouterComponent = () => {
      useRouter();
      return null;
    };
    await expect(renderApp(<UseRouterComponent />)).rejects.toThrow('Missing Router');
  });

  test('push/replace/reload/back/forward/prefetch call expected router actions', async () => {
    const capture = { router: null as RouterApi | null };
    const setRouter = (router: RouterApi) => {
      capture.router = router;
    };
    const changeRoute = vi.fn(async () => {});
    const prefetchRoute = spyPrefetchRoute();

    const Probe = () => {
      setRouter(useRouter() as unknown as RouterApi);
      return null;
    };

    const view = await renderApp(
      <RouterContext
        value={{
          route: { path: '/start', query: '', hash: '' },
          changeRoute,
        }}
      >
        <Probe />
      </RouterContext>,
    );

    if (!capture.router) {
      throw new Error('router was not initialized');
    }

    const pushStateSpy = vi.spyOn(window.history, 'pushState');
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState');
    const backSpy = vi.spyOn(window.history, 'back');
    const forwardSpy = vi.spyOn(window.history, 'forward');

    await act(async () => {
      await capture.router!.push('?query=1');
      await capture.router!.replace('?query=2');
      await capture.router!.reload();
      capture.router!.back();
      capture.router!.forward();
      capture.router!.prefetch('/prefetch?x=1#h');
    });

    expect(changeRoute).toHaveBeenNthCalledWith(
      1,
      { path: '/start', query: 'query=1', hash: '' },
      expect.objectContaining({
        shouldScroll: false,
        history: 'push',
        url: expect.any(URL),
      }),
    );
    expect(changeRoute).toHaveBeenNthCalledWith(
      2,
      { path: '/start', query: 'query=2', hash: '' },
      expect.objectContaining({
        shouldScroll: false,
        history: 'replace',
        url: expect.any(URL),
      }),
    );
    expect(changeRoute).toHaveBeenNthCalledWith(
      3,
      { path: '/start', query: '', hash: '' },
      {
        shouldScroll: false,
        refetch: true,
        history: 'replace',
        url: expect.any(URL),
      },
    );
    const firstUrl = (
      (changeRoute.mock.calls[0] as unknown[] | undefined)?.[1] as { url?: URL } | undefined
    )?.url;
    expect(firstUrl?.href).toContain('/start?query=1');
    const secondUrl = (
      (changeRoute.mock.calls[1] as unknown[] | undefined)?.[1] as { url?: URL } | undefined
    )?.url;
    expect(secondUrl?.href).toContain('/start?query=2');
    expect(pushStateSpy).not.toHaveBeenCalled();
    expect(replaceStateSpy).not.toHaveBeenCalled();
    expect(backSpy).toHaveBeenCalledTimes(1);
    expect(forwardSpy).toHaveBeenCalledTimes(1);
    expect(prefetchRoute).toHaveBeenCalledWith(
      {
        path: '/prefetch',
        query: 'x=1',
        hash: '#h',
      },
      undefined,
    );

    view.unmount();
  });

  test('push/replace execute a factory href through changeRoute', async () => {
    const capture = { router: null as RouterApi | null };
    const setRouter = (router: RouterApi) => {
      capture.router = router;
    };
    const changeRoute = vi.fn(async () => {});

    const Probe = () => {
      setRouter(useRouter() as unknown as RouterApi);
      return null;
    };

    const view = await renderApp(
      <RouterContext
        value={{
          route: { path: '/start', query: '', hash: '' },
          changeRoute,
        }}
      >
        <Probe />
      </RouterContext>,
    );

    if (!capture.router) {
      throw new Error('router was not initialized');
    }

    await act(async () => {
      await capture.router!.push(
        post({
          params: { slug: 'a b/c' },
          search: { tab: 'comments' },
          hash: 'top',
        }),
      );
      await capture.router!.replace(
        post({
          params: { slug: 'a b/c' },
          search: { tab: 'comments' },
          hash: 'top',
        }),
      );
    });

    const expectedRoute = {
      path: '/posts/a%20b%2Fc',
      query: 'tab=comments',
      hash: '#top',
    };
    expect(changeRoute).toHaveBeenNthCalledWith(
      1,
      expectedRoute,
      expect.objectContaining({ history: 'push', url: expect.any(URL) }),
    );
    expect(changeRoute).toHaveBeenNthCalledWith(
      2,
      expectedRoute,
      expect.objectContaining({ history: 'replace', url: expect.any(URL) }),
    );
    const pushedUrl = (
      (changeRoute.mock.calls[0] as unknown[] | undefined)?.[1] as { url?: URL } | undefined
    )?.url;
    expect(pushedUrl?.href).toContain('/posts/a%20b%2Fc?tab=comments#top');

    view.unmount();
  });

  test('prefetch resolves raw and factory hrefs under a basePath', async () => {
    vi.stubEnv('WAKU_CONFIG_BASE_PATH', '/base/');
    try {
      expect(import.meta.env.WAKU_CONFIG_BASE_PATH).toBe('/base/');
      const capture = { router: null as RouterApi | null };
      const prefetchRoute = spyPrefetchRoute();
      const Probe = () => {
        capture.router = useRouter() as unknown as RouterApi;
        return null;
      };

      const view = await renderApp(
        <RouterContext
          value={{
            route: { path: '/start', query: '', hash: '' },
            changeRoute: vi.fn(async () => {}),
          }}
        >
          <Probe />
        </RouterContext>,
      );

      if (!capture.router) {
        throw new Error('router was not initialized');
      }

      await act(async () => {
        capture.router!.prefetch('/static');
        capture.router!.prefetch(post({ params: { slug: 'a' } }));
      });

      expect(prefetchRoute).toHaveBeenNthCalledWith(
        1,
        {
          path: '/static',
          query: '',
          hash: '',
        },
        undefined,
      );
      expect(prefetchRoute).toHaveBeenNthCalledWith(
        2,
        {
          path: '/posts/a',
          query: '',
          hash: '',
        },
        undefined,
      );

      view.unmount();
    } finally {
      vi.stubEnv('WAKU_CONFIG_BASE_PATH', '/');
    }
  });

  test('useParams returns decoded params for the matching route', async () => {
    const capture = { params: undefined as unknown };
    const Probe = () => {
      capture.params = useParams({ from: '/posts/[slug]' });
      return null;
    };

    const view = await renderApp(
      <RouterHostContext
        value={{
          route: { path: '/posts/a%20b', query: '', hash: '' },
          navigate: async () => {},
        }}
      >
        <Probe />
      </RouterHostContext>,
    );

    expect(capture.params).toEqual({ slug: 'a b' });
    view.unmount();
  });

  test('useParams returns null when the pattern does not match', async () => {
    const capture = { params: undefined as unknown };
    const Probe = () => {
      capture.params = useParams({ from: '/posts/[slug]' });
      return null;
    };

    const view = await renderApp(
      <RouterHostContext
        value={{
          route: { path: '/about', query: '', hash: '' },
          navigate: async () => {},
        }}
      >
        <Probe />
      </RouterHostContext>,
    );

    expect(capture.params).toBeNull();
    view.unmount();
  });

  test('route hooks match an exact path literally', async () => {
    const exactRoute = unstable_createRouteHref({
      path: '/exact/[slug]',
      search: postsSearchCodec,
      exactPath: true,
    });
    const capture = {
      params: undefined as unknown,
      search: undefined as unknown,
      setSearch: undefined as ReturnType<typeof useSetSearch<string, { tab: string }>> | undefined,
    };
    const Probe = () => {
      capture.params = useParams({ from: exactRoute.path, exactPath: true });
      capture.search = useSearch(exactRoute);
      capture.setSearch = useSetSearch(exactRoute);
      return null;
    };
    const navigate = vi.fn(async () => {});
    const renderAt = (path: string) =>
      renderApp(
        <RouterHostContext value={{ route: { path, query: 'tab=a', hash: '' }, navigate }}>
          <Probe />
        </RouterHostContext>,
      );

    const exactView = await renderAt('/exact/[slug]');
    expect(capture.params).toEqual({});
    expect(capture.search).toEqual({ tab: 'a' });
    await capture.setSearch!({ tab: 'b' });
    expect(navigate).toHaveBeenCalledTimes(1);
    exactView.unmount();

    const otherView = await renderAt('/exact/x');
    expect(capture.params).toBeNull();
    expect(capture.search).toBeNull();
    await capture.setSearch!({ tab: 'b' });
    expect(navigate).toHaveBeenCalledTimes(1);
    otherView.unmount();
  });

  test('useParams params are typed from the pattern', () => {
    // Type-level assertions; the component is never rendered.
    const TypeProbe = () => {
      const slugParams = useParams({ from: '/posts/[slug]' });
      if (slugParams) {
        const slug: string = slugParams.slug;
        void slug;
        // @ts-expect-error unknown param name
        void slugParams.id;
      }
      const catchAllParams = useParams({ from: '/docs/[...path]' });
      if (catchAllParams) {
        const path: string[] = catchAllParams.path;
        void path;
      }
      const options: { exactPath?: true } = {};
      const _maybeParams = useParams({ from: '/posts/[slug]', ...options });
      expectType<TypeEqual<typeof _maybeParams, {} | { slug: string } | null>>(true);
      return null;
    };
    expect(typeof TypeProbe).toBe('function');
  });

  test('useParams re-renders when the route path changes', async () => {
    const capture = { params: undefined as unknown };
    let setRoute: ((route: { path: string; query: string; hash: string }) => void) | undefined;

    const Probe = () => {
      capture.params = useParams({ from: '/posts/[slug]' });
      return null;
    };

    const Harness = () => {
      const [route, setRouteState] = useState({
        path: '/posts/a',
        query: '',
        hash: '',
      });
      setRoute = setRouteState;
      return (
        <RouterHostContext
          value={{
            route,
            navigate: async () => {},
          }}
        >
          <Probe />
        </RouterHostContext>
      );
    };

    const view = await renderApp(<Harness />);
    expect(capture.params).toEqual({ slug: 'a' });

    await act(async () => {
      setRoute!({ path: '/posts/b', query: '', hash: '' });
    });
    expect(capture.params).toEqual({ slug: 'b' });

    view.unmount();
  });

  test('useSearch and useSetSearch work under a bare RouterHost', async () => {
    window.history.replaceState({}, '', '/outer#global');
    const navigate = vi.fn(async () => {});
    const capture = {
      params: undefined as unknown,
      search: undefined as unknown,
    };
    const Probe = () => {
      capture.params = useParams({ from: '/posts/[slug]' });
      capture.search = useSearch(post);
      const setSearch = useSetSearch(post);
      return (
        <button
          type="button"
          onClick={() => {
            void setSearch({ tab: 'x' }, { history: 'replace', scroll: true });
          }}
        >
          set
        </button>
      );
    };

    const view = await renderApp(
      <RouterHostContext
        value={{
          route: {
            path: '/posts/hello',
            query: 'tab=comments',
            hash: '#local',
          },
          navigate,
        }}
      >
        <Probe />
      </RouterHostContext>,
    );

    expect(capture.params).toEqual({ slug: 'hello' });
    expect(capture.search).toEqual({ tab: 'comments' });

    await act(async () => {
      view.container.querySelector('button')!.click();
    });
    expect(navigate).toHaveBeenCalledWith('/posts/hello?tab=x#local', {
      history: 'replace',
      scroll: true,
    });

    view.unmount();
  });

  test('useSetSearch is a no-op when the host path does not match', async () => {
    const navigate = vi.fn(async () => {});
    const Probe = () => {
      const setSearch = useSetSearch({
        path: post.path,
        searchCodec: postsSearchCodec,
      });
      return (
        <button
          type="button"
          onClick={() => {
            void setSearch({ tab: 'x' });
          }}
        >
          set
        </button>
      );
    };

    const view = await renderApp(
      <RouterHostContext
        value={{
          route: { path: '/about', query: '', hash: '' },
          navigate,
        }}
      >
        <Probe />
      </RouterHostContext>,
    );

    await act(async () => {
      view.container.querySelector('button')!.click();
    });
    expect(navigate).not.toHaveBeenCalled();

    view.unmount();
  });

  test('Link intercepts normal click and skips alt/defaultPrevented clicks', async () => {
    const changeRoute = vi.fn(async () => {});
    const prefetchRoute = spyPrefetchRoute();

    const view = await renderApp(
      <RouterContext
        value={{
          route: { path: '/start', query: '', hash: '' },
          changeRoute,
        }}
      >
        <>
          <Link to="/next">next</Link>
          <Link to="/prevented" onClick={(event) => event.preventDefault()}>
            prevented
          </Link>
        </>
      </RouterContext>,
    );

    const links = view.container.querySelectorAll('a');
    const normalClick = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    links[0]!.dispatchEvent(normalClick);
    await flush();

    expect(normalClick.defaultPrevented).toBe(true);
    // a click only preloads modules; a fetch started here could never be
    // reused, since changeRoute looks the cache up in the same task
    expect(prefetchRoute).not.toHaveBeenCalled();
    expect(changeRoute).toHaveBeenCalledTimes(1);
    expect(changeRoute).toHaveBeenCalledWith(
      { path: '/next', query: '', hash: '' },
      expect.objectContaining({
        shouldScroll: true,
        history: 'push',
        url: expect.any(URL),
      }),
    );
    const firstUrl = (
      (changeRoute.mock.calls[0] as unknown[] | undefined)?.[1] as { url?: URL } | undefined
    )?.url;
    expect(firstUrl?.href).toContain('/next');

    const altClick = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    links[0]!.dispatchEvent(altClick);
    expect(changeRoute).toHaveBeenCalledTimes(1);

    const preventedClick = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    links[1]!.dispatchEvent(preventedClick);
    expect(changeRoute).toHaveBeenCalledTimes(1);

    view.unmount();
  });

  test('Link re-scrolls to the same hash on a repeated click', async () => {
    const changeRoute = vi.fn(async () => {});
    // Same href as the link's resolved target, so `internalOnClick` takes the
    // "no route change" path that previously bailed out entirely.
    window.history.replaceState({}, '', '/start#target');

    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      return;
    });
    const restoreScrollY = stubScrollY(100);
    const hashTarget = document.createElement('div');
    hashTarget.id = 'target';
    const getBoundingClientRectSpy = vi
      .spyOn(hashTarget, 'getBoundingClientRect')
      .mockReturnValue({ top: 30 } as DOMRect);
    document.body.append(hashTarget);

    const view = await renderApp(
      <RouterContext
        value={{
          route: { path: '/start', query: '', hash: '#target' },
          changeRoute,
        }}
      >
        <Link to="/start#target" data-testid="hash-link">
          hash
        </Link>
      </RouterContext>,
    );
    try {
      const link = view.container.querySelector('[data-testid="hash-link"]')!;
      await act(async () => {
        link.dispatchEvent(
          new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            button: 0,
          }),
        );
        await Promise.resolve();
      });

      // No route change (the href is unchanged), but it should still scroll.
      expect(changeRoute).not.toHaveBeenCalled();
      expect(scrollToSpy).toHaveBeenCalledWith({
        left: 0,
        top: 130,
        behavior: 'auto',
      });
    } finally {
      view.unmount();
      scrollToSpy.mockRestore();
      getBoundingClientRectSpy.mockRestore();
      hashTarget.remove();
      window.history.replaceState({}, '', '/');
      restoreScrollY();
    }
  });

  test('Link with scroll={false} does not re-scroll on a same-hash click', async () => {
    const changeRoute = vi.fn(async () => {});
    window.history.replaceState({}, '', '/start#target');

    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      return;
    });
    const hashTarget = document.createElement('div');
    hashTarget.id = 'target';
    document.body.append(hashTarget);

    const view = await renderApp(
      <RouterContext
        value={{
          route: { path: '/start', query: '', hash: '#target' },
          changeRoute,
        }}
      >
        <Link to="/start#target" scroll={false} data-testid="hash-link">
          hash
        </Link>
      </RouterContext>,
    );
    try {
      const link = view.container.querySelector('[data-testid="hash-link"]')!;
      await act(async () => {
        link.dispatchEvent(
          new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            button: 0,
          }),
        );
        await Promise.resolve();
      });

      expect(changeRoute).not.toHaveBeenCalled();
      expect(scrollToSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      scrollToSpy.mockRestore();
      hashTarget.remove();
      window.history.replaceState({}, '', '/');
    }
  });

  test('Link intercepts target and download clicks', async () => {
    const changeRoute = vi.fn(async () => {});
    const prefetchRoute = spyPrefetchRoute();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const view = await renderApp(
      <RouterContext
        value={{
          route: { path: '/start', query: '', hash: '' },
          changeRoute,
        }}
      >
        <>
          <Link to="/next" target="_blank" data-testid="target-link">
            target
          </Link>
          <Link to="/next" download data-testid="download-link">
            download
          </Link>
        </>
      </RouterContext>,
    );

    const click = () =>
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
      });
    const targetClick = click();
    const secondTargetClick = click();
    const downloadClick = click();
    const secondDownloadClick = click();
    view.container.querySelector('[data-testid="target-link"]')?.dispatchEvent(targetClick);
    view.container.querySelector('[data-testid="target-link"]')?.dispatchEvent(secondTargetClick);
    view.container.querySelector('[data-testid="download-link"]')?.dispatchEvent(downloadClick);
    view.container
      .querySelector('[data-testid="download-link"]')
      ?.dispatchEvent(secondDownloadClick);
    await flush();

    expect(targetClick.defaultPrevented).toBe(true);
    expect(secondTargetClick.defaultPrevented).toBe(true);
    expect(downloadClick.defaultPrevented).toBe(true);
    expect(secondDownloadClick.defaultPrevented).toBe(true);
    expect(prefetchRoute).not.toHaveBeenCalled();
    expect(changeRoute).toHaveBeenCalledTimes(4);
    expect(warnSpy).toHaveBeenCalledTimes(4);
    expect(warnSpy).toHaveBeenCalledWith(
      '[Link] `target` is discouraged. Use `<a>` for this case.',
    );
    expect(warnSpy).toHaveBeenCalledWith(
      '[Link] `download` is discouraged. Use `<a>` for this case.',
    );

    view.unmount();
    warnSpy.mockRestore();
  });

  test('Link refuses another origin without prefetching or preloading', async () => {
    const changeRoute = vi.fn(async () => {});
    const prefetchRoute = spyPrefetchRoute();
    const preload = vi.fn();
    (globalThis as Record<string, unknown>).__WAKU_ROUTER_PREFETCH__ = preload;
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const view = await renderApp(
      <ErrorBoundary>
        <RouterContext
          value={{
            route: { path: '/start', query: '', hash: '' },
            changeRoute,
          }}
        >
          <Link
            to="https://user:pw@other.example/dashboard"
            unstable_prefetchOnEnter={{}}
            data-testid="external-link"
          >
            external
          </Link>
        </RouterContext>
      </ErrorBoundary>,
    );
    try {
      const link = view.container.querySelector('[data-testid="external-link"]')!;
      link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      const click = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
      });
      await act(async () => {
        link.dispatchEvent(click);
      });
      await flush();

      expect(click.defaultPrevented).toBe(true);
      expect(prefetchRoute).not.toHaveBeenCalled();
      expect(preload).not.toHaveBeenCalled();
      expect(changeRoute).not.toHaveBeenCalled();
      expect(view.container.textContent).toContain(
        'cannot navigate to another origin: https://other.example/dashboard',
      );
    } finally {
      consoleErrorSpy.mockRestore();
      delete (globalThis as Record<string, unknown>).__WAKU_ROUTER_PREFETCH__;
      view.unmount();
    }
  });

  test('Link handles prefetchOnEnter and prefetchOnView', async () => {
    const prefetchRoute = spyPrefetchRoute();
    const onMouseEnter = vi.fn();

    const view = await renderApp(
      <RouterContext
        value={{
          route: { path: '/start', query: '', hash: '' },
          changeRoute: vi.fn(async () => {}),
        }}
      >
        <Link
          to="/next"
          unstable_prefetchOnEnter={{}}
          unstable_prefetchOnView={{}}
          onMouseEnter={onMouseEnter}
        >
          next
        </Link>
      </RouterContext>,
    );

    const link = view.container.querySelector('a');
    if (!link) {
      throw new Error('expected link');
    }

    link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(prefetchRoute).toHaveBeenCalledWith(
      {
        path: '/next',
        query: '',
        hash: '',
      },
      {},
    );
    expect(onMouseEnter).toHaveBeenCalledTimes(1);

    const observer = getIntersectionObserverMockInstance();
    expect(observer.observe).toHaveBeenCalledWith(link);
    observer.callback(
      [
        {
          isIntersecting: true,
          target: link,
        } as unknown as IntersectionObserverEntry,
      ],
      observer,
    );
    expect(prefetchRoute).toHaveBeenCalledTimes(2);

    view.unmount();
    expect(observer.disconnect).toHaveBeenCalledTimes(1);
  });

  test('Link attaches prefetchOnView observer when enabled after mount', async () => {
    const view = await renderApp(
      <RouterContext
        value={{
          route: { path: '/start', query: '', hash: '' },
          changeRoute: vi.fn(async () => {}),
        }}
      >
        <PrefetchOnViewToggleLink />
      </RouterContext>,
    );

    const link = view.container.querySelector('a');
    if (!link) {
      throw new Error('expected link');
    }

    const ctor = globalThis.IntersectionObserver as unknown as {
      mock?: { calls: unknown[][] };
    };
    expect(ctor.mock?.calls.length ?? 0).toBe(0);

    const enableButton = view.container.querySelector('[data-testid="enable-prefetch-on-view"]');
    if (!(enableButton instanceof HTMLButtonElement)) {
      throw new Error('expected enable button');
    }
    enableButton.click();
    await flush();

    const observer = getIntersectionObserverMockInstance();
    expect(observer.observe).toHaveBeenCalledWith(link);
    view.unmount();
  });

  test('Link ref supports object refs and callback cleanup', async () => {
    const contextValue = {
      route: { path: '/start', query: '', hash: '' },
      changeRoute: vi.fn(async () => {}),
    };

    const objectRef: { current: HTMLAnchorElement | null } = { current: null };
    const callbackCleanup = vi.fn();
    const callbackRef = vi.fn(() => callbackCleanup);

    const objectView = await renderApp(
      <RouterContext value={contextValue}>
        <Link to="/next" ref={objectRef}>
          next
        </Link>
      </RouterContext>,
    );
    expect(objectRef.current?.tagName).toBe('A');
    objectView.unmount();
    expect(objectRef.current).toBeNull();

    const callbackView = await renderApp(
      <RouterContext value={contextValue}>
        <Link to="/next" ref={callbackRef}>
          next
        </Link>
      </RouterContext>,
    );
    callbackView.unmount();

    expect(callbackRef).toHaveBeenCalledTimes(1);
    expect(callbackCleanup).toHaveBeenCalledTimes(1);
  });

  test('Link callback ref without cleanup receives null on unmount', async () => {
    const callbackRef = vi.fn<(node: HTMLAnchorElement | null) => void>();

    const view = await renderApp(
      <RouterContext
        value={{
          route: { path: '/start', query: '', hash: '' },
          changeRoute: vi.fn(async () => {}),
        }}
      >
        <Link to="/next" ref={callbackRef}>
          next
        </Link>
      </RouterContext>,
    );

    const link = view.container.querySelector('a');
    expect(callbackRef).toHaveBeenCalledTimes(1);
    expect(callbackRef).toHaveBeenCalledWith(link);

    view.unmount();

    expect(callbackRef).toHaveBeenCalledTimes(2);
    expect(callbackRef).toHaveBeenLastCalledWith(null);
  });
});

describe('Slice', () => {
  test('renders without a Router', async () => {
    const slotId = unstable_getSliceSlotId('slice-1');
    const elements = {
      [slotId]: <div data-testid="slice">slice-content</div>,
    };

    const view = await renderWithMinimalRoot(<Slice id="slice-1" />, elements);

    expect(view.container.textContent).toContain('slice-content');
    view.unmount();
  });

  test('lazy slice fetches once, dedupes, and clears the request on completion', async () => {
    const view = await renderWithMinimalRoot(
      <>
        <Slice id="slice-1" lazy fallback={<div data-testid="fallback-1">loading 1</div>} />
        <Slice id="slice-1" lazy fallback={<div data-testid="fallback-2">loading 2</div>} />
      </>,
      {},
    );

    const refetch = getRefetchMock();
    expect(view.container.textContent).toContain('loading 1');
    expect(view.container.textContent).toContain('loading 2');
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(refetch).toHaveBeenCalledWith(unstable_encodeSliceId('slice-1'));
    // released when it settles, so the slice can be fetched again later
    expect(slices().getInFlightSliceCount()).toBe(0);

    view.unmount();
  });

  test('lazy slice fetch is shared across independent roots; both stores receive the merge', async () => {
    const slotId = unstable_getSliceSlotId('slice-1');
    const pending = createDeferred<Record<string, unknown>>();
    const refetch = installRefetch(vi.fn<RefetchInner>(() => pending.promise));

    const view = await renderApp(
      <>
        <div data-testid="root-a">
          <Root initialRscPath="">
            <Slice id="slice-1" lazy fallback={<div data-testid="fallback-a">fallback-a</div>} />
          </Root>
        </div>
        <div data-testid="root-b">
          <Root initialRscPath="">
            <Slice id="slice-1" lazy fallback={<div data-testid="fallback-b">fallback-b</div>} />
          </Root>
        </div>
      </>,
    );

    expect(view.container.textContent).toContain('fallback-a');
    expect(view.container.textContent).toContain('fallback-b');
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(refetch).toHaveBeenCalledWith(unstable_encodeSliceId('slice-1'));
    expect(slices().getInFlightSliceCount()).toBe(1);

    await act(async () => {
      pending.resolve({
        [slotId]: <div data-testid="slice-body">slice-content</div>,
      });
    });

    expect(view.container.querySelector('[data-testid="root-a"]')?.textContent).toContain(
      'slice-content',
    );
    expect(view.container.querySelector('[data-testid="root-b"]')?.textContent).toContain(
      'slice-content',
    );
    expect(slices().getInFlightSliceCount()).toBe(0);

    view.unmount();
  });

  test('replace slice fetch is shared across independent callers; both merges receive the result', async () => {
    const pending = createDeferred<Record<string, unknown>>();
    const refetch = installRefetch(vi.fn<RefetchInner>(async () => pending.promise));
    const mergeA = vi.fn(async (data: Record<string, unknown>) => data);
    const mergeB = vi.fn(async (data: Record<string, unknown>) => data);

    slices().fetchSlice(
      'slice-1',
      mergeA as Parameters<ReturnType<typeof slices>['fetchSlice']>[1],
      true,
    );
    slices().fetchSlice(
      'slice-1',
      mergeB as Parameters<ReturnType<typeof slices>['fetchSlice']>[1],
      true,
    );

    expect(refetch).toHaveBeenCalledTimes(1);
    expect(refetch).toHaveBeenCalledWith(unstable_encodeSliceId('slice-1'));
    expect(slices().getInFlightSliceCount()).toBe(1);

    await act(async () => {
      pending.resolve({
        [unstable_getSliceSlotId('slice-1')]: <div data-testid="slice-body">slice-content</div>,
      });
    });

    expect(mergeA).toHaveBeenCalledTimes(1);
    expect(mergeB).toHaveBeenCalledTimes(1);
    expect(slices().getInFlightSliceCount()).toBe(0);
  });

  test('a replace slice fetch does not adopt an in-flight non-replace fetch', async () => {
    const stale = createDeferred<Record<string, unknown>>();
    const fresh = createDeferred<Record<string, unknown>>();
    let calls = 0;
    const refetch = installRefetch(
      vi.fn<RefetchInner>(async () => {
        calls += 1;
        return calls === 1 ? stale.promise : fresh.promise;
      }),
    );
    const mergeLazy = vi.fn(async (data: Record<string, unknown>) => data);
    const mergeHmr = vi.fn(async (data: Record<string, unknown>) => data);
    const slotId = unstable_getSliceSlotId('slice-1');

    slices().fetchSlice(
      'slice-1',
      mergeLazy as Parameters<ReturnType<typeof slices>['fetchSlice']>[1],
    );
    slices().fetchSlice(
      'slice-1',
      mergeHmr as Parameters<ReturnType<typeof slices>['fetchSlice']>[1],
      true,
    );

    expect(refetch).toHaveBeenCalledTimes(2);
    expect(slices().getInFlightSliceCount()).toBe(1);

    await act(async () => {
      stale.resolve({ [slotId]: 'stale' });
    });
    expect(mergeHmr).not.toHaveBeenCalled();

    await act(async () => {
      fresh.resolve({ [slotId]: 'fresh' });
    });
    expect(mergeHmr).toHaveBeenCalledTimes(1);
    expect(mergeHmr.mock.calls[0]?.[0]).toEqual({ [slotId]: 'fresh' });
    expect(slices().getInFlightSliceCount()).toBe(0);
  });

  test('lazy slice skips fetch when static element exists', async () => {
    const slotId = unstable_getSliceSlotId('slice-1');
    const elements = {
      [slotId]: <div>loaded</div>,
      [ETAGS_ID]: { [slotId]: IMMUTABLE_ETAG },
    };

    const view = await renderWithMinimalRoot(
      <Slice id="slice-1" lazy fallback={<div>fallback</div>} />,
      elements,
    );

    const refetch = getRefetchMock();
    expect(view.container.textContent).toContain('loaded');
    expect(refetch).not.toHaveBeenCalled();

    view.unmount();
  });

  test('lazy slice with existing non-static slot still refetches', async () => {
    const slotId = unstable_getSliceSlotId('slice-1');
    const elements = {
      [slotId]: <div>loaded</div>,
      [ETAGS_ID]: { [slotId]: 'v1' },
    };

    const view = await renderWithMinimalRoot(
      <Slice id="slice-1" lazy fallback={<div>fallback</div>} />,
      elements,
    );

    const refetch = getRefetchMock();
    expect(view.container.textContent).toContain('loaded');
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(refetch).toHaveBeenCalledWith(unstable_encodeSliceId('slice-1'));

    view.unmount();
  });

  test('logs refetch failures and clears the request', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const refetch = vi.fn<RefetchInner>(async () => ({}));
    refetch.mockRejectedValueOnce(new Error('slice failed'));
    installRefetch(refetch);

    const view = await renderWithMinimalRoot(
      <Slice id="slice-1" lazy fallback={<div>fallback</div>} />,
      {},
    );

    expect(consoleSpy).toHaveBeenCalledWith('Failed to fetch slice:', expect.any(Error));
    // a failed fetch releases the id too, so a retry is possible
    expect(slices().getInFlightSliceCount()).toBe(0);

    view.unmount();
  });

  test('reloads when a slice comes from a different build', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reloadSpy = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    const refetch = vi.fn<RefetchInner>(async () => ({}));
    refetch.mockRejectedValueOnce(createBuildIdMismatchForTest());
    installRefetch(refetch);
    try {
      const view = await renderWithMinimalRoot(
        <Slice id="slice-1" lazy fallback={<div>fallback</div>} />,
        {},
      );

      expect(reloadSpy).toHaveBeenCalledOnce();
      expect(consoleSpy).not.toHaveBeenCalled();

      view.unmount();
    } finally {
      consoleSpy.mockRestore();
      reloadSpy.mockRestore();
    }
  });

  test('logs a slice from a different build after reloading once', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reloadSpy = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    const refetch = vi.fn<RefetchInner>(async () => {
      throw createBuildIdMismatchForTest();
    });
    installRefetch(refetch);
    try {
      const first = await renderWithMinimalRoot(
        <Slice id="slice-1" lazy fallback={<div>fallback</div>} />,
        {},
      );
      first.unmount();
      const second = await renderWithMinimalRoot(
        <Slice id="slice-1" lazy fallback={<div>fallback</div>} />,
        {},
      );

      expect(reloadSpy).toHaveBeenCalledOnce();
      expect(consoleSpy).toHaveBeenCalledWith('Failed to fetch slice:', expect.any(Error));

      second.unmount();
    } finally {
      consoleSpy.mockRestore();
      reloadSpy.mockRestore();
    }
  });
});

describe('Router integration', () => {
  const makeProbe = (capture: { router: RouterApi | null }) => {
    const setRouter = (router: RouterApi) => {
      capture.router = router;
    };
    const Probe = () => {
      const router = useRouter() as unknown as RouterApi;
      setRouter(router);
      return (
        <div data-testid="route-probe">
          {router.path}|{router.query}|{router.hash}
        </div>
      );
    };
    return Probe;
  };

  const startElements = (probe: ReactElement) => ({
    [unstable_getRouteSlotId('/start')]: probe,
    [ROUTE_ID]: ['/start', ''],
    [IS_STATIC_ID]: false,
  });

  test('push and replace reject another origin without a request', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const refetch = installRefetch(vi.fn<RefetchInner>(async () => ({})));
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      startElements(<Probe />),
    );
    const href = window.location.href;
    try {
      await expect(capture.router!.push('https://user:pw@other.example/start')).rejects.toThrow(
        'cannot navigate to another origin: https://other.example/start',
      );
      await expect(capture.router!.replace('//other.example/start')).rejects.toThrow(
        'cannot navigate to another origin',
      );
      expect(refetch).not.toHaveBeenCalled();
      expect(window.location.href).toBe(href);
    } finally {
      view.unmount();
    }
  });

  test('push rejects another origin under a base path', async () => {
    vi.stubEnv('WAKU_CONFIG_BASE_PATH', '/app/');
    window.history.replaceState({}, '', '/app/start');
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const refetch = installRefetch(vi.fn<RefetchInner>(async () => ({})));
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      startElements(<Probe />),
    );
    try {
      for (const to of ['https://other.example/start', '//other.example/start']) {
        await expect(capture.router!.push(to)).rejects.toThrow('cannot navigate to another origin');
      }
      expect(refetch).not.toHaveBeenCalled();
      expect(window.location.pathname).toBe('/app/start');
    } finally {
      view.unmount();
      vi.stubEnv('WAKU_CONFIG_BASE_PATH', '/');
    }
  });

  test('the router host rejects another origin', async () => {
    const capture = { navigate: null as RouterHost['navigate'] | null };
    const Probe = () => {
      capture.navigate = useRouterHost().navigate;
      return null;
    };
    const refetch = installRefetch(vi.fn<RefetchInner>(async () => ({})));
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      startElements(<Probe />),
    );
    try {
      await expect(
        capture.navigate!('https://other.example/start', { history: 'push' }),
      ).rejects.toThrow('cannot navigate to another origin');
      expect(refetch).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  test('changeRoute refuses another origin through the boundary', async () => {
    const capture = { changeRoute: null as ChangeRoute | null };
    const Probe = () => {
      capture.changeRoute = useContext(RouterContext)!.changeRoute;
      return null;
    };
    const refetch = installRefetch(vi.fn<RefetchInner>(async () => ({})));
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    testHoisted.elements = startElements(<Probe />);
    const view = await renderApp(
      <ErrorBoundary>
        <Router initialRoute={{ path: '/start', query: '', hash: '' }} />
      </ErrorBoundary>,
    );
    try {
      await act(async () => {
        await expect(
          capture.changeRoute!(
            { path: '/start', query: '', hash: '' },
            {
              shouldScroll: false,
              history: 'push',
              url: new URL('https://other.example/start'),
            },
          ),
        ).rejects.toThrow('cannot navigate to another origin');
        await flush();
      });
      expect(refetch).not.toHaveBeenCalled();
      expect(view.container.textContent).toContain(
        'cannot navigate to another origin: https://other.example/start',
      );
    } finally {
      consoleErrorSpy.mockRestore();
      view.unmount();
    }
  });

  test('initializes Root with encoded route and query params', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);

    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [ROUTE_ID]: ['/start', 'a=1'],
      [IS_STATIC_ID]: false,
    };

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: 'a=1', hash: '#hash' },
      },
      elements,
    );

    const rootProps = vi.mocked(Root).mock.calls[0]?.[0] as Parameters<typeof Root>[0] | undefined;
    expect(rootProps?.initialRscPath).toBe(unstable_encodeRoutePath('/start'));
    const initialParams = rootProps?.initialRscParams as URLSearchParams | undefined;
    expect(initialParams).toBeDefined();
    expect(initialParams!.get('query')).toBe('a=1');
    expect(capture.router?.hash).toBe('#hash');

    view.unmount();
  });

  test('Router provides a host whose own keys are exactly route and navigate', async () => {
    const capture = { keys: undefined as PropertyKey[] | undefined };
    const Probe = () => {
      capture.keys = Reflect.ownKeys(useRouterHost());
      return null;
    };

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [ROUTE_ID]: ['/start', ''],
      },
    );

    expect(capture.keys).toEqual(['route', 'navigate']);
    view.unmount();
  });

  test('keeps initial params stable until the Router commits', async () => {
    const elements = {
      [unstable_getRouteSlotId('/start')]: <div />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };
    const view = await renderRouterInStrictMode(
      { initialRoute: { path: '/start', query: 'a=1', hash: '' } },
      elements,
    );
    const params = vi
      .mocked(Root)
      .mock.calls.map(([props]) => props.initialRscParams as URLSearchParams);

    expect(params.length).toBeGreaterThan(1);
    expect(params.every((item) => item === params[0])).toBe(true);

    const nextView = await renderRouter(
      { initialRoute: { path: '/start', query: 'a=1', hash: '' } },
      elements,
    );
    expect(vi.mocked(Root).mock.calls.at(-1)?.[0].initialRscParams).not.toBe(params[0]);
    view.unmount();
    nextView.unmount();
  });

  test('uses route data as initial route', async () => {
    window.history.replaceState({}, '', '/missing');

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);

    const elements = {
      [unstable_getRouteSlotId('/404')]: <Probe />,
      [ROUTE_ID]: ['/404', ''],
      [IS_STATIC_ID]: true,
    };

    const view = await renderRouterInStrictMode({}, elements);
    expect(capture.router?.path).toBe('/404');
    view.unmount();
  });

  test('installs its declarative enhancers once and removes them on unmount (StrictMode)', async () => {
    const elements = {
      [unstable_getRouteSlotId('/start')]: <div>start</div>,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: true,
    };
    const view = await renderRouterInStrictMode(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      elements,
    );

    expect(testHoisted.enhancerCount()).toBe(2);

    view.unmount();

    expect(testHoisted.enhancerCount()).toBe(0);
  });

  test('a server function route update keeps the base path', async () => {
    vi.stubEnv('WAKU_CONFIG_BASE_PATH', '/docs/');
    try {
      window.history.replaceState({}, '', '/docs/start');
      const elements = {
        [unstable_getRouteSlotId('/start')]: <div>start</div>,
        [unstable_getRouteSlotId('/next')]: <div>next</div>,
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      };
      const view = await renderRouter(
        { initialRoute: { path: '/start', query: '', hash: '' } },
        elements,
      );

      expect(testHoisted.enhancerCount()).toBe(2);
      await act(async () => {
        await testHoisted.emitActionElements({
          [ROUTE_ID]: ['/next', ''],
          [IS_STATIC_ID]: false,
        });
        await flush();
      });
      await flush();

      expect(window.location.pathname).toBe('/docs/next');

      view.unmount();
    } finally {
      vi.stubEnv('WAKU_CONFIG_BASE_PATH', '/');
    }
  });

  test('a server function route response renders its payload at the destination', async () => {
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <div>start</div>,
        [unstable_getRouteSlotId('/next')]: <div>next</div>,
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      },
    );
    try {
      expect(testHoisted.enhancerCount()).toBe(2);
      await act(async () => {
        await testHoisted.emitActionElements({
          [ROUTE_ID]: ['/next', ''],
          [IS_STATIC_ID]: false,
          [unstable_getRouteSlotId('/next')]: <div>updated destination</div>,
        });
      });
      expect(view.container.textContent).toContain('updated destination');
      expect(window.location.pathname).toBe('/next');
    } finally {
      view.unmount();
    }
  });

  test('a server function update for the settled route does not navigate', async () => {
    window.history.replaceState({}, '', '/start#section');
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '#section' } },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      },
    );
    const pushStateSpy = vi.spyOn(window.history, 'pushState');

    try {
      await act(async () => {
        await testHoisted.emitActionElements({
          [ROUTE_ID]: ['/start', ''],
          [IS_STATIC_ID]: false,
        });
        await flush();
      });

      expect(capture.router?.hash).toBe('#section');
      expect(pushStateSpy).not.toHaveBeenCalled();
    } finally {
      pushStateSpy.mockRestore();
      view.unmount();
    }
  });

  test('a server function response marks a static route as static', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const refetch = vi.fn<RefetchInner>(async () => ({}));
    installRefetch(refetch);

    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/next')]: <Probe />,
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      },
    );

    await act(async () => {
      await testHoisted.emitActionElements({
        [ROUTE_ID]: ['/next', ''],
        [IS_STATIC_ID]: true,
      });
      await flush();
    });
    expect(capture.router?.path).toBe('/next');

    await act(async () => {
      await capture.router!.push('/start');
      await flush();
    });
    refetch.mockClear();
    await act(async () => {
      await capture.router!.push('/next');
      await flush();
    });

    // the response said /next is static, so going back to it needs no request
    expect(refetch).not.toHaveBeenCalled();

    view.unmount();
  });

  test('a cancelled navigation keeps the etags of the elements on screen', async () => {
    const startSlot = unstable_getRouteSlotId('/start');
    const never = new Promise<never>(() => {});
    const Never = () => use(never);
    installRefetch(
      vi.fn<RefetchInner>(async (rscPath) =>
        rscPath === unstable_encodeRoutePath('/never')
          ? {
              [unstable_getRouteSlotId('/never')]: <Never />,
              [ROUTE_ID]: ['/never', ''],
              [IS_STATIC_ID]: false,
            }
          : never,
      ),
    );
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const Immutable = () => {
      const elements = use(useElementsPromise());
      return <i data-testid="immutable">{String(isImmutableElement(elements, startSlot))}</i>;
    };
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [startSlot]: (
          <>
            <Probe />
            <Immutable />
          </>
        ),
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: true,
        [ETAGS_ID]: { [startSlot]: IMMUTABLE_ETAG },
      },
    );
    try {
      const immutable = () =>
        view.container.querySelector('[data-testid="immutable"]')?.textContent;
      expect(immutable()).toBe('true');
      // /never's merge waits in its transition; reusing the static /start
      // cancels it and merges back the elements on screen
      await act(async () => {
        void capture.router!.push('/never');
        await flush();
      });
      await act(async () => {
        void capture.router!.push('/start?x=1');
        await flush();
      });

      expect(immutable()).toBe('true');
    } finally {
      view.unmount();
    }
  });

  test('a server function 404 keeps the requested url', async () => {
    window.history.replaceState({}, '', '/start?a=1');
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [unstable_getRouteSlotId('/404')]: <Probe />,
      [ROUTE_ID]: ['/start', 'a=1'],
      [IS_STATIC_ID]: false,
      [HAS404_ID]: true,
    };
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: 'a=1', hash: '' } },
      elements,
    );

    await act(async () => {
      await testHoisted.emitActionElements({
        [ROUTE_ID]: ['/404', ''],
        [IS_STATIC_ID]: false,
      });
      await flush();
    });
    await flush();

    expect(capture.router?.path).toBe('/404');
    expect(window.location.pathname + window.location.search).toBe('/start?a=1');

    view.unmount();
  });

  test('push performs refetch for dynamic routes', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);

    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [unstable_getRouteSlotId('/next')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      elements,
    );

    if (!capture.router) {
      throw new Error('router not initialized');
    }
    const refetch = getRefetchMock();

    await act(async () => {
      await capture.router!.push('/next?x=1#h');
    });

    expect(refetch).toHaveBeenCalledTimes(1);
    expect(refetch.mock.calls[0]?.[0]).toBe(unstable_encodeRoutePath('/next'));
    const params = refetch.mock.calls[0]?.[1] as URLSearchParams;
    expect(params.get('query')).toBe('x=1');
    expect(capture.router.path).toBe('/next');
    expect(capture.router.query).toBe('x=1');
    expect(capture.router.hash).toBe('#h');

    view.unmount();
  });

  test('normal navigation queues its pending fetch before committing the response', async () => {
    const pending = createDeferred<Record<string, unknown>>();
    installRefetch(vi.fn<RefetchInner>(() => pending.promise));
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    let mergeElements: ReturnType<typeof useMergeElements> | undefined;
    const Content = () => {
      mergeElements = useMergeElements();
      return (
        <>
          <Probe />
          <Slot id="shared" />
        </>
      );
    };
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <Content />,
        [unstable_getRouteSlotId('/next')]: <Content />,
        shared: <div>initial</div>,
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      },
    );
    try {
      let pushed: Promise<void> | undefined;
      await act(async () => {
        pushed = capture.router!.push('/next');
        await Promise.resolve();
      });

      expect(currentFetch()).toHaveBeenCalledTimes(1);
      expect(testHoisted.mergeTypes).toEqual(['async']);
      expect(capture.router?.path).toBe('/start');
      expect(window.location.pathname).toBe('/start');

      await act(async () => {
        await mergeElements!({ shared: <div>server action</div> });
      });
      expect(view.container.textContent).toContain('server action');
      testHoisted.mergeTypes.length = 0;

      await act(async () => {
        pending.resolve({
          shared: <div>route response</div>,
          [IS_STATIC_ID]: false,
        });
        await pushed;
      });

      expect(testHoisted.mergeTypes).toEqual(['sync']);
      expect(capture.router?.path).toBe('/next');
      expect(window.location.pathname).toBe('/next');
      expect(view.container.textContent).toContain('server action');
      expect(view.container.textContent).not.toContain('route response');
    } finally {
      pending.resolve({});
      view.unmount();
    }
  });

  test('query navigation commits its route after an action updates the old query', async () => {
    const pending = createDeferred<Record<string, unknown>>();
    const refetch = installRefetch(vi.fn<RefetchInner>(() => pending.promise));
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const slotId = unstable_getRouteSlotId('/start');
    let mergeElements: ReturnType<typeof useMergeElements> | undefined;
    const Content = ({ label }: { label: string }) => {
      mergeElements = useMergeElements();
      return (
        <>
          <Probe />
          <div data-testid="route-content">{label}</div>
        </>
      );
    };
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [slotId]: <Content label="initial" />,
        [ETAGS_ID]: { [slotId]: 'initial' },
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      },
    );
    try {
      let pushed: Promise<void> | undefined;
      await act(async () => {
        pushed = capture.router!.push('?x=1');
        await Promise.resolve();
      });
      await act(async () => {
        await mergeElements!(
          adoptElements({
            [slotId]: <Content label="action" />,
            [ETAGS_ID]: { [slotId]: 'action' },
          }),
        );
      });

      await act(async () => {
        pending.resolve({
          [slotId]: <Content label="destination" />,
          [ETAGS_ID]: { [slotId]: 'destination' },
          [IS_STATIC_ID]: false,
        });
        await pushed;
      });

      expect(capture.router?.query).toBe('x=1');
      expect(view.container.textContent).toContain('destination');
      expect(view.container.textContent).not.toContain('action');

      let reloadEtags: Etags | undefined;
      refetch.mockImplementationOnce(async (_rscPath, _rscParams, options) => {
        reloadEtags = collectEtags(options?.unstable_base ?? {});
        return {
          [slotId]: <Content label="reloaded" />,
          [ETAGS_ID]: { [slotId]: 'reloaded' },
          [IS_STATIC_ID]: false,
        };
      });
      await act(async () => {
        await capture.router!.reload();
      });
      expect(reloadEtags).toEqual({ [slotId]: 'destination' });
    } finally {
      view.unmount();
    }
  });

  // (Removed) The old test 'committing a route whose slot has not arrived
  // renders nothing instead of crashing' covered the missing-slot guard. The
  // route now derives from the elements' ROUTE_ID, which the server always ships
  // with the matching route slot, so a route ahead of its slot is unrepresentable
  // and the guard is gone.

  test('push accepts a factory href with search', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);

    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [unstable_getRouteSlotId('/posts/hello')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      elements,
    );

    if (!capture.router) {
      throw new Error('router not initialized');
    }
    const refetch = getRefetchMock();

    await act(async () => {
      await capture.router!.push(
        post({
          params: { slug: 'hello' },
          search: { tab: 'comments' },
        }),
      );
    });

    expect(refetch).toHaveBeenCalledTimes(1);
    expect(refetch.mock.calls[0]?.[0]).toBe(unstable_encodeRoutePath('/posts/hello'));
    expect(capture.router.path).toBe('/posts/hello');
    expect(capture.router.query).toBe('tab=comments');

    view.unmount();
  });

  test('link transitions still write committed history after pathname drift', async () => {
    const PendingLabel = () => {
      const { pending } = useNavigationStatus();
      return pending ? <div>Pending...</div> : null;
    };
    const firstNavigation = createDeferred<Record<string, unknown>>();
    const secondNavigation = createDeferred<Record<string, unknown>>();
    const thirdNavigation = createDeferred<Record<string, unknown>>();
    const refetch = vi
      .fn<RefetchInner>()
      .mockImplementationOnce(() => firstNavigation.promise)
      .mockImplementationOnce(() => secondNavigation.promise)
      .mockImplementationOnce(() => thirdNavigation.promise);
    installRefetch(refetch);
    window.history.replaceState({}, '', '/one');

    const view = await renderRouterInStrictMode(
      {
        initialRoute: { path: '/one', query: '', hash: '' },
      },
      {
        [unstable_getRouteSlotId('/one')]: (
          <>
            <h1>Page 1</h1>
            <Link to="/two">
              Go to two
              <PendingLabel />
            </Link>
          </>
        ),
        [unstable_getRouteSlotId('/two')]: (
          <>
            <h1>Page 2</h1>
            <Link to="/three">
              Go to three
              <PendingLabel />
            </Link>
          </>
        ),
        [unstable_getRouteSlotId('/three')]: (
          <>
            <h1>Page 3</h1>
            <Link to="/two">
              Go back to two
              <PendingLabel />
            </Link>
          </>
        ),
        [ROUTE_ID]: ['/one', ''],
        [IS_STATIC_ID]: false,
      },
    );

    try {
      const clickLink = async (text: string) => {
        const link = Array.from(view.container.querySelectorAll('a')).find(
          (anchor) => anchor.textContent === text,
        ) as HTMLAnchorElement | undefined;
        if (!link) {
          throw new Error(`Link not found: ${text}`);
        }
        await act(async () => {
          link.dispatchEvent(
            new MouseEvent('click', {
              bubbles: true,
              cancelable: true,
              button: 0,
            }),
          );
          await Promise.resolve();
        });
      };

      expect(window.location.pathname).toBe('/one');
      expect(view.container.textContent).toContain('Page 1');

      await clickLink('Go to two');
      expect(view.container.textContent).toContain('Pending...');
      expect(view.container.textContent).toContain('Page 1');
      expect(window.location.pathname).toBe('/one');

      firstNavigation.resolve({
        [ROUTE_ID]: ['/two', ''],
        [IS_STATIC_ID]: false,
      });
      await flush();

      expect(view.container.textContent).toContain('Page 2');
      expect(window.location.pathname).toBe('/two');

      await clickLink('Go to three');
      expect(view.container.textContent).toContain('Pending...');
      expect(view.container.textContent).toContain('Page 2');
      expect(window.location.pathname).toBe('/two');
      window.history.replaceState({}, '', '/one');
      expect(window.location.pathname).toBe('/one');

      secondNavigation.resolve({
        [ROUTE_ID]: ['/three', ''],
        [IS_STATIC_ID]: false,
      });
      await flush();

      expect(view.container.textContent).toContain('Page 3');
      expect(window.location.pathname).toBe('/three');

      await clickLink('Go back to two');
      expect(view.container.textContent).toContain('Pending...');
      expect(view.container.textContent).toContain('Page 3');
      expect(window.location.pathname).toBe('/three');

      thirdNavigation.resolve({
        [ROUTE_ID]: ['/two', ''],
        [IS_STATIC_ID]: false,
      });
      await flush();

      expect(view.container.textContent).toContain('Page 2');
      expect(window.location.pathname).toBe('/two');
    } finally {
      view.unmount();
    }
  });

  test('push to a new path with hash scrolls using destination hash after history write', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const NextRoute = () => (
      <>
        <Probe />
        <div id="target">target</div>
      </>
    );
    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [unstable_getRouteSlotId('/next')]: <NextRoute />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };

    const scrollSnapshots: Array<{ pathname: string; hash: string }> = [];
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      scrollSnapshots.push({
        pathname: window.location.pathname,
        hash: window.location.hash,
      });
    });
    const restoreScrollY = stubScrollY(100);
    const getBoundingClientRectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.id === 'target') {
          return { top: 40 } as DOMRect;
        }
        return {
          bottom: 0,
          height: 0,
          left: 0,
          right: 0,
          top: 0,
          width: 0,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      });

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      elements,
    );
    try {
      document.body.append(view.container);
      if (!capture.router) {
        throw new Error('router not initialized');
      }

      await act(async () => {
        await capture.router!.push('/next#target');
      });
      await flush();

      expect(scrollToSpy).toHaveBeenCalledWith({
        left: 0,
        top: 140,
        behavior: 'instant',
      });
      expect(scrollSnapshots).toEqual([
        {
          pathname: '/next',
          hash: '#target',
        },
      ]);
    } finally {
      view.unmount();
      getBoundingClientRectSpy.mockRestore();
      restoreScrollY();
    }
  });

  test('a server rewrite drops a hash target the response did not keep', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const nextSlotId = unstable_getRouteSlotId('/next');
    let land: (() => void) | undefined;
    const refetch = vi.fn<RefetchInner>(
      () =>
        new Promise((resolve) => {
          land = () =>
            resolve({
              [unstable_getRouteSlotId('/rewritten')]: (
                <>
                  <Probe />
                  <div id="intro">intro</div>
                </>
              ),
              [ROUTE_ID]: ['/rewritten', ''],
              [IS_STATIC_ID]: false,
            });
        }),
    );
    installRefetch(refetch);
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [nextSlotId]: <div>shell</div>,
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
        [ETAGS_ID]: { [nextSlotId]: IMMUTABLE_ETAG },
      },
    );
    try {
      document.body.append(view.container);
      const pushed = capture.router!.push('/next#intro', {
        unstable_instant: true,
      });
      await act(async () => {
        await flush();
      });
      scrollToSpy.mockClear();

      // the rewritten route has an #intro of its own, but it was never asked for
      await act(async () => {
        land!();
        await pushed;
        await flush();
      });

      expect(capture.router!.path).toBe('/rewritten');
      expect(scrollToSpy).not.toHaveBeenCalled();
    } finally {
      view.container.remove();
      view.unmount();
      scrollToSpy.mockRestore();
    }
  });

  test('a named element that is not an anchor is not a hash target', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const refetch = vi.fn<RefetchInner>(async () => ({}));
    installRefetch(refetch);
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/next')]: (
          <>
            <Probe />
            <input name="section" readOnly />
          </>
        ),
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      },
    );
    try {
      document.body.append(view.container);
      await act(async () => {
        await capture.router!.push('/next');
        await flush();
      });
      scrollToSpy.mockClear();

      // same path, so a real target would scroll and a miss does nothing
      await act(async () => {
        await capture.router!.push('/next#section');
        await flush();
      });

      expect(scrollToSpy).not.toHaveBeenCalled();
    } finally {
      view.container.remove();
      view.unmount();
      scrollToSpy.mockRestore();
    }
  });

  test('a later navigation drops a hash target that never arrived', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const refetch = vi.fn<RefetchInner>(async () => ({}));
    installRefetch(refetch);
    const MergeButton = () => {
      const fetchRsc = useFetchRsc();
      const mergeElements = useMergeElements();
      return (
        <button data-testid="merge-late" onClick={() => void mergeElements(fetchRsc('late'))} />
      );
    };
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/a')]: (
          <>
            <Probe />
            <MergeButton />
          </>
        ),
        [unstable_getRouteSlotId('/b')]: (
          <>
            <Probe />
            <MergeButton />
            <Slot id="late" />
          </>
        ),
        late: <div>nothing yet</div>,
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      },
    );
    try {
      document.body.append(view.container);
      // the target never shows up on /a
      await act(async () => {
        await capture.router!.push('/a#target');
        await flush();
      });
      await act(async () => {
        await capture.router!.push('/b', { scroll: false });
        await flush();
      });
      scrollToSpy.mockClear();

      refetch.mockResolvedValueOnce({ late: <div id="target">target</div> });
      await act(async () => {
        view.container.querySelector<HTMLButtonElement>('[data-testid="merge-late"]')?.click();
        await flush();
      });

      expect(scrollToSpy).not.toHaveBeenCalled();
    } finally {
      view.container.remove();
      view.unmount();
      scrollToSpy.mockRestore();
    }
  });

  test('a reader who scrolls is not pulled to a late hash target', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const nextSlotId = unstable_getRouteSlotId('/next');
    let land: (() => void) | undefined;
    const refetch = vi.fn<RefetchInner>(
      () =>
        new Promise((resolve) => {
          land = () =>
            resolve({
              extra: <div id="target">target</div>,
              [ROUTE_ID]: ['/next', ''],
              [IS_STATIC_ID]: false,
            });
        }),
    );
    installRefetch(refetch);
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [nextSlotId]: (
          <>
            <Probe />
            <Slot id="extra" />
          </>
        ),
        extra: <div>placeholder</div>,
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
        [ETAGS_ID]: { [nextSlotId]: IMMUTABLE_ETAG },
      },
    );
    try {
      document.body.append(view.container);
      const pushed = capture.router!.push('/next#target', {
        unstable_instant: true,
      });
      await act(async () => {
        await flush();
      });
      scrollToSpy.mockClear();

      // the reader takes over before the target arrives
      window.dispatchEvent(new Event('wheel'));
      await act(async () => {
        land!();
        await pushed;
        await flush();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(document.getElementById('target')).not.toBeNull();
      expect(scrollToSpy).not.toHaveBeenCalled();
    } finally {
      view.container.remove();
      view.unmount();
      scrollToSpy.mockRestore();
    }
  });

  test('a malformed escape does not spoil the rest of a hash target', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const refetch = vi.fn<RefetchInner>(async () => ({}));
    installRefetch(refetch);
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const restoreScrollY = stubScrollY(100);
    const getBoundingClientRectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        return { top: this.id === 'foo bar%ZZ' ? 40 : 0 } as DOMRect;
      });
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/next')]: (
          <>
            <Probe />
            <div id="foo bar%ZZ">target</div>
          </>
        ),
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      },
    );
    try {
      document.body.append(view.container);
      // %20 decodes, %ZZ is not an escape and stays as written
      await act(async () => {
        await capture.router!.push('/next#foo%20bar%ZZ');
        await flush();
      });

      expect(scrollToSpy).toHaveBeenLastCalledWith({
        left: 0,
        top: 140,
        behavior: 'instant',
      });
    } finally {
      view.container.remove();
      view.unmount();
      getBoundingClientRectSpy.mockRestore();
      scrollToSpy.mockRestore();
      restoreScrollY();
    }
  });

  test('a percent encoded #top still means the top of the document', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const refetch = vi.fn<RefetchInner>(async () => ({}));
    installRefetch(refetch);
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const restoreScrollY = stubScrollY(100);
    const getBoundingClientRectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        return {
          top: this === document.documentElement ? -100 : 0,
        } as DOMRect;
      });
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/next')]: <Probe />,
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      },
    );
    try {
      document.body.append(view.container);
      await act(async () => {
        await capture.router!.push('/next');
        await flush();
      });
      scrollToSpy.mockClear();

      await act(async () => {
        await capture.router!.push('/next#%74op');
        await flush();
      });

      expect(scrollToSpy).toHaveBeenCalledTimes(1);
      expect(scrollToSpy).toHaveBeenLastCalledWith({
        left: 0,
        top: 0,
        behavior: 'auto',
      });
    } finally {
      view.container.remove();
      view.unmount();
      getBoundingClientRectSpy.mockRestore();
      scrollToSpy.mockRestore();
      restoreScrollY();
    }
  });

  test('a hash target can be an old style name anchor', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const restoreScrollY = stubScrollY(100);
    const getBoundingClientRectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        return {
          top: this.getAttribute('name') === 'target' ? 40 : 0,
        } as DOMRect;
      });
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/next')]: <Probe />,
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      },
    );
    const anchor = document.createElement('a');
    anchor.setAttribute('name', 'target');
    try {
      document.body.append(view.container);
      document.body.append(anchor);
      await act(async () => {
        await capture.router!.push('/next#target');
        await flush();
      });

      expect(scrollToSpy).toHaveBeenLastCalledWith({
        left: 0,
        top: 140,
        behavior: 'instant',
      });
    } finally {
      anchor.remove();
      view.container.remove();
      view.unmount();
      getBoundingClientRectSpy.mockRestore();
      scrollToSpy.mockRestore();
      restoreScrollY();
    }
  });

  test('a #top hash with no such element means the top of the document', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const refetch = vi.fn<RefetchInner>(async () => ({}));
    installRefetch(refetch);
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const restoreScrollY = stubScrollY(100);
    const getBoundingClientRectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        // the document is scrolled down, so the root starts above the viewport
        return {
          top: this === document.documentElement ? -100 : 0,
        } as DOMRect;
      });
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/next')]: <Probe />,
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      },
    );
    try {
      document.body.append(view.container);
      await act(async () => {
        await capture.router!.push('/next');
        await flush();
      });
      scrollToSpy.mockClear();

      // same path, so a missing target would not fall back to the top
      await act(async () => {
        await capture.router!.push('/next#top');
        await flush();
      });

      expect(scrollToSpy).toHaveBeenCalledTimes(1);
      expect(scrollToSpy).toHaveBeenLastCalledWith({
        left: 0,
        top: 0,
        behavior: 'auto',
      });
    } finally {
      view.container.remove();
      view.unmount();
      getBoundingClientRectSpy.mockRestore();
      scrollToSpy.mockRestore();
      restoreScrollY();
    }
  });

  test('push to a new path with hash applies scroll-margin-top offset', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const NextRoute = () => (
      <>
        <Probe />
        <div id="target" style={{ scrollMarginTop: '24px' }}>
          target
        </div>
      </>
    );
    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [unstable_getRouteSlotId('/next')]: <NextRoute />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };

    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      return;
    });
    const restoreScrollY = stubScrollY(100);
    const getBoundingClientRectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.id === 'target') {
          return { top: 40 } as DOMRect;
        }
        return {
          bottom: 0,
          height: 0,
          left: 0,
          right: 0,
          top: 0,
          width: 0,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      });

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      elements,
    );
    try {
      document.body.append(view.container);
      if (!capture.router) {
        throw new Error('router not initialized');
      }

      await act(async () => {
        await capture.router!.push('/next#target');
      });
      await flush();

      expect(scrollToSpy).toHaveBeenCalledWith({
        left: 0,
        top: 116,
        behavior: 'instant',
      });
    } finally {
      view.unmount();
      getBoundingClientRectSpy.mockRestore();
      restoreScrollY();
    }
  });

  test('query-only push preserves scroll by default', async () => {
    window.history.replaceState({}, '', '/start?a=1');

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [ROUTE_ID]: ['/start', 'a=1'],
      [IS_STATIC_ID]: false,
    };
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      return;
    });

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: 'a=1', hash: '' },
      },
      elements,
    );
    try {
      if (!capture.router) {
        throw new Error('router not initialized');
      }

      await act(async () => {
        await capture.router!.push('/start?a=2');
      });

      expect(capture.router.query).toBe('a=2');
      expect(window.location.pathname).toBe('/start');
      expect(window.location.search).toBe('?a=2');
      expect(scrollToSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  test('hash-only push scrolls to hash target by default', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };

    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      return;
    });
    const restoreScrollY = stubScrollY(100);
    const hashTarget = document.createElement('div');
    hashTarget.id = 'target';
    const getBoundingClientRectSpy = vi
      .spyOn(hashTarget, 'getBoundingClientRect')
      .mockReturnValue({ top: 30 } as DOMRect);
    document.body.append(hashTarget);

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      elements,
    );
    try {
      if (!capture.router) {
        throw new Error('router not initialized');
      }

      await act(async () => {
        await capture.router!.push('/start#target');
      });

      expect(scrollToSpy).toHaveBeenCalledWith({
        left: 0,
        top: 130,
        behavior: 'auto',
      });
      expect(window.location.hash).toBe('#target');
      expect(capture.router.hash).toBe('#target');
      // the hash never reaches the server, so there is nothing to fetch
      expect(getRefetchMock()).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      getBoundingClientRectSpy.mockRestore();
      hashTarget.remove();
      restoreScrollY();
    }
  });

  test('hash-only push scrolls to a percent-encoded (non-ASCII) hash target', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };

    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      return;
    });
    const restoreScrollY = stubScrollY(100);
    // `%E6%97%A5...` is the percent-encoded form of the id "日本語見出し", which
    // is how `URL.hash` (and therefore `route.hash`) represents a non-ASCII
    // fragment. Use the encoded form explicitly so the test reproduces the bug
    // regardless of how the test environment's URL parser encodes the fragment.
    const encodedHash = '%E6%97%A5%E6%9C%AC%E8%AA%9E%E8%A6%8B%E5%87%BA%E3%81%97';
    const decodedId = '日本語見出し';
    const hashTarget = document.createElement('div');
    hashTarget.id = decodedId;
    const getBoundingClientRectSpy = vi
      .spyOn(hashTarget, 'getBoundingClientRect')
      .mockReturnValue({ top: 30 } as DOMRect);
    document.body.append(hashTarget);

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      elements,
    );
    try {
      if (!capture.router) {
        throw new Error('router not initialized');
      }

      await act(async () => {
        await capture.router!.push(`/start#${encodedHash}`);
      });

      expect(scrollToSpy).toHaveBeenCalledWith({
        left: 0,
        top: 130,
        behavior: 'auto',
      });
      expect(decodeURIComponent(window.location.hash)).toBe(`#${decodedId}`);
    } finally {
      view.unmount();
      getBoundingClientRectSpy.mockRestore();
      hashTarget.remove();
      restoreScrollY();
    }
  });

  test('hash-only push prefers the raw hash id over the decoded id', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };

    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      return;
    });
    const restoreScrollY = stubScrollY(100);
    // Per the HTML fragment navigation algorithm, the raw fragment must be
    // tried first and the percent-decoded form only as a fallback. With both
    // ids present, `#a%20b` must scroll to `id="a%20b"`, not `id="a b"`.
    const rawTarget = document.createElement('div');
    rawTarget.id = 'a%20b';
    const decodedTarget = document.createElement('div');
    decodedTarget.id = 'a b';
    const rawRectSpy = vi
      .spyOn(rawTarget, 'getBoundingClientRect')
      .mockReturnValue({ top: 30 } as DOMRect);
    const decodedRectSpy = vi
      .spyOn(decodedTarget, 'getBoundingClientRect')
      .mockReturnValue({ top: 500 } as DOMRect);
    document.body.append(rawTarget, decodedTarget);

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      elements,
    );
    try {
      if (!capture.router) {
        throw new Error('router not initialized');
      }

      await act(async () => {
        await capture.router!.push('/start#a%20b');
      });

      expect(scrollToSpy).toHaveBeenCalledWith({
        left: 0,
        top: 130,
        behavior: 'auto',
      });
    } finally {
      view.unmount();
      rawRectSpy.mockRestore();
      decodedRectSpy.mockRestore();
      rawTarget.remove();
      decodedTarget.remove();
      restoreScrollY();
    }
  });

  test('hash-only push preserves scroll when hash target is missing', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      return;
    });

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      elements,
    );
    try {
      if (!capture.router) {
        throw new Error('router not initialized');
      }

      await act(async () => {
        await capture.router!.push('/start#missing');
      });

      expect(scrollToSpy).not.toHaveBeenCalled();
      expect(window.location.hash).toBe('#missing');
      expect(capture.router.hash).toBe('#missing');
    } finally {
      view.unmount();
    }
  });

  test('path change push with scroll false preserves scroll position', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [unstable_getRouteSlotId('/next')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      return;
    });

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      elements,
    );
    try {
      if (!capture.router) {
        throw new Error('router not initialized');
      }

      await act(async () => {
        await capture.router!.push('/next', { scroll: false });
      });

      expect(capture.router.path).toBe('/next');
      expect(scrollToSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  test('push writes history and renders the error when refetch fails', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const refetch = vi.fn<RefetchInner>(async () => ({}));
    refetch.mockRejectedValueOnce(new Error('refetch failed'));
    installRefetch(refetch);
    const historyPushSpy = vi.spyOn(window.history, 'pushState');

    const elements = {
      root: (
        <>
          <Probe />
          <ErrorBoundary>
            <Children />
          </ErrorBoundary>
        </>
      ),
      [unstable_getRouteSlotId('/start')]: <p>start</p>,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };

    testHoisted.elements = elements;
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = await renderApp(
      <ErrorBoundary>
        <Router initialRoute={{ path: '/start', query: '', hash: '' }} />
      </ErrorBoundary>,
    );
    try {
      if (!capture.router) {
        throw new Error('router not initialized');
      }

      await act(async () => {
        await expect(capture.router!.push('/next')).rejects.toThrow('refetch failed');
        await flush();
      });
      expect(historyPushSpy).toHaveBeenCalledTimes(1);
      expect(window.location.pathname).toBe('/next');
      expect(capture.router.path).toBe('/next');
      expect(view.container.textContent).toContain('Caught an unexpected error');
    } finally {
      consoleErrorSpy.mockRestore();
      view.unmount();
    }
  });

  test('push skips refetch for static routes', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);

    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: true,
    };

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      elements,
    );

    if (!capture.router) {
      throw new Error('router not initialized');
    }
    const refetch = getRefetchMock();

    await act(async () => {
      await capture.router!.push('/start?x=2');
    });

    expect(refetch).not.toHaveBeenCalled();
    expect(capture.router.query).toBe('x=2');

    view.unmount();
  });

  test('a second root fetches a static route it has never loaded', async () => {
    const captureA = { router: null as RouterApi | null };
    const captureB = { router: null as RouterApi | null };
    const CaptureContext = createContext<{
      router: RouterApi | null;
    } | null>(null);
    const Probe = () => {
      const capture = useContext(CaptureContext);
      const router = useRouter() as unknown as RouterApi;
      if (capture) {
        capture.router = router;
      }
      return <div data-testid="route-probe">{router.path}</div>;
    };
    const staticSlot = unstable_getRouteSlotId('/static');
    const refetch = installRefetch(
      vi.fn<RefetchInner>(async (rscPath) => {
        if (rscPath === unstable_encodeRoutePath('/static')) {
          return {
            [staticSlot]: <div data-testid="page-static">static-content</div>,
            [ROUTE_ID]: ['/static', ''],
            [IS_STATIC_ID]: true,
          };
        }
        return {};
      }),
    );

    testHoisted.elements = {
      root: (
        <>
          <Probe />
          <Children />
        </>
      ),
      [unstable_getRouteSlotId('/start')]: <div data-testid="page-start">start</div>,
      [unstable_getRouteSlotId('/other')]: <div data-testid="page-other">other</div>,
    };

    const view = await renderApp(
      <>
        <div data-testid="root-a">
          <CaptureContext value={captureA}>
            <Router initialRoute={{ path: '/start', query: '', hash: '' }} />
          </CaptureContext>
        </div>
        <div data-testid="root-b">
          <CaptureContext value={captureB}>
            <Router initialRoute={{ path: '/other', query: '', hash: '' }} />
          </CaptureContext>
        </div>
      </>,
    );

    expect(captureA.router).toBeTruthy();
    expect(captureB.router).toBeTruthy();

    await act(async () => {
      await captureA.router!.push('/static');
    });
    await flush();

    expect(view.container.querySelector('[data-testid="root-a"]')?.textContent).toContain(
      'static-content',
    );
    const callsAfterA = refetch.mock.calls.length;
    expect(callsAfterA).toBeGreaterThan(0);

    await act(async () => {
      await captureB.router!.push('/static');
    });
    await flush();

    expect(view.container.querySelector('[data-testid="root-b"]')?.textContent).toContain(
      'static-content',
    );
    expect(refetch.mock.calls.length).toBeGreaterThan(callsAfterA);

    view.unmount();
  });

  test('a second root prefetches a static route it has never loaded', async () => {
    const captureA = { router: null as RouterApi | null };
    const captureB = { router: null as RouterApi | null };
    const CaptureContext = createContext<{
      router: RouterApi | null;
    } | null>(null);
    const Probe = () => {
      const capture = useContext(CaptureContext);
      const router = useRouter() as unknown as RouterApi;
      if (capture) {
        capture.router = router;
      }
      return <div data-testid="route-probe">{router.path}</div>;
    };
    const staticSlot = unstable_getRouteSlotId('/static');
    installRefetch(
      vi.fn<RefetchInner>(async (rscPath) => {
        if (rscPath === unstable_encodeRoutePath('/static')) {
          return {
            [staticSlot]: <div data-testid="page-static">static-content</div>,
            [ROUTE_ID]: ['/static', ''],
            [IS_STATIC_ID]: true,
          };
        }
        return {};
      }),
    );

    testHoisted.elements = {
      root: (
        <>
          <Probe />
          <Children />
        </>
      ),
      [unstable_getRouteSlotId('/start')]: <div data-testid="page-start">start</div>,
      [unstable_getRouteSlotId('/other')]: <div data-testid="page-other">other</div>,
    };

    const view = await renderApp(
      <>
        <div data-testid="root-a">
          <CaptureContext value={captureA}>
            <Router initialRoute={{ path: '/start', query: '', hash: '' }} />
          </CaptureContext>
        </div>
        <div data-testid="root-b">
          <CaptureContext value={captureB}>
            <Router initialRoute={{ path: '/other', query: '', hash: '' }} />
          </CaptureContext>
        </div>
      </>,
    );

    await act(async () => {
      await captureA.router!.push('/static');
    });
    await flush();

    expect(view.container.querySelector('[data-testid="root-a"]')?.textContent).toContain(
      'static-content',
    );
    // B has never loaded /static, so the shared set must not skip this
    expect(prefetchRsc).not.toHaveBeenCalled();
    captureB.router!.prefetch('/static');
    expect(prefetchRsc).toHaveBeenCalled();
    expect(prefetchRsc.mock.calls[0]?.[0]).toBe(unstable_encodeRoutePath('/static'));

    view.unmount();
  });

  test('prefetch ignores a __WAKU_ROUTER_PREFETCH__ that is not a function', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    (globalThis as Record<string, unknown>).__WAKU_ROUTER_PREFETCH__ = document.createElement('a');

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [ROUTE_ID]: ['/start', ''],
      },
    );
    capture.router!.prefetch('/next');

    expect(prefetchRsc).toHaveBeenCalledTimes(1);

    view.unmount();
  });

  test('prefetch skips static route and preloads modules for dynamic route', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);

    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: true,
    };

    const prefetchHook = vi.fn((path: string, callback: (id: string) => void) => {
      callback(`/assets/${path}.js`);
    });
    (globalThis as Record<string, unknown>).__WAKU_ROUTER_PREFETCH__ = prefetchHook;

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      elements,
    );

    if (!capture.router) {
      throw new Error('router not initialized');
    }

    capture.router.prefetch('/start');
    expect(prefetchRsc).not.toHaveBeenCalled();

    capture.router.prefetch('/next?x=1');
    expect(prefetchRsc).toHaveBeenCalledTimes(1);
    expect(prefetchRsc.mock.calls[0]?.[0]).toBe(unstable_encodeRoutePath('/next'));
    const params = prefetchRsc.mock.calls[0]?.[1] as URLSearchParams;
    expect(params.get('query')).toBe('x=1');
    expect(prefetchHook).toHaveBeenCalledWith('/next', expect.any(Function));
    expect(preloadModule).toHaveBeenCalledWith('/assets//next.js', {
      as: 'script',
    });

    view.unmount();
  });

  test('a build mismatch drops an idle prefetch without reloading', async () => {
    const pending = createDeferred<Record<string, unknown>>();
    prefetchRsc.mockReturnValue(pending.promise);
    const refetch = installRefetch(
      vi.fn<RefetchInner>(async () => ({
        [ROUTE_ID]: ['/next', ''],
        [IS_STATIC_ID]: false,
      })),
    );
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/next')]: <Probe />,
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      },
    );
    const reloadSpy = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    try {
      await act(async () => {
        capture.router!.prefetch('/next');
        pending.reject(createBuildIdMismatchForTest());
        await flush();
      });

      expect(window.location.pathname).toBe('/start');
      expect(reloadSpy).not.toHaveBeenCalled();

      await act(async () => {
        await capture.router!.push('/next');
      });
      expect(refetch).toHaveBeenCalledOnce();
    } finally {
      pending.resolve({});
      reloadSpy.mockRestore();
      view.unmount();
    }
  });

  test('a build mismatch reloads the target of an adopted prefetch', async () => {
    const pending = createDeferred<Record<string, unknown>>();
    prefetchRsc.mockReturnValue(pending.promise);
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/next')]: <Probe />,
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      },
    );
    const reloadSpy = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    try {
      capture.router!.prefetch('/next');
      const navigation = capture.router!.push('/next');
      await Promise.resolve();

      pending.reject(createBuildIdMismatchForTest());
      await act(async () => {
        await navigation;
      });

      expect(window.location.pathname).toBe('/next');
      expect(reloadSpy).toHaveBeenCalledOnce();
    } finally {
      pending.resolve({});
      reloadSpy.mockRestore();
      view.unmount();
    }
  });

  test('a build mismatch reloads the target of every navigation', async () => {
    installRefetch(
      vi.fn<RefetchInner>(async () => {
        throw createBuildIdMismatchForTest();
      }),
    );
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      },
    );
    const reloadSpy = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    try {
      await act(async () => {
        await capture.router!.push('/next');
      });
      await act(async () => {
        await capture.router!.push('/other');
      });

      expect(reloadSpy).toHaveBeenCalledTimes(2);
      expect(window.location.pathname).toBe('/other');
    } finally {
      reloadSpy.mockRestore();
      view.unmount();
    }
  });

  test('a hover prefetch without a router is a no-op', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => {
      errors.push(event.error);
      event.preventDefault();
    };
    window.addEventListener('error', onError);
    try {
      await act(async () => {
        root.render(
          <Link to="/next" unstable_prefetchOnEnter={{}}>
            next
          </Link>,
        );
      });
      const anchor = container.querySelector('a');
      if (!anchor) {
        throw new Error('anchor not rendered');
      }
      await act(async () => {
        anchor.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }));
      });
      expect(errors).toEqual([]);
      expect(prefetchRsc).not.toHaveBeenCalled();
      act(() => root.unmount());
    } finally {
      window.removeEventListener('error', onError);
      container.remove();
    }
  });

  test('a hover prefetch skips a link that only adds a hash', async () => {
    const prefetchRoute = spyPrefetchRoute();
    const view = await renderApp(
      <RouterContext
        value={{
          route: { path: '/start', query: '', hash: '' },
          changeRoute: vi.fn(async () => {}),
        }}
      >
        <Link to="/start#target" unstable_prefetchOnEnter={{}}>
          target
        </Link>
      </RouterContext>,
    );

    const link = view.container.querySelector('a');
    if (!link) {
      throw new Error('expected link');
    }
    link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));

    // the hash never reaches the server, so there is nothing to prefetch
    expect(prefetchRoute).not.toHaveBeenCalled();

    view.unmount();
  });

  test('a hover prefetch compares with the route on screen, not the address bar', async () => {
    // an interceptor or a failed navigation leaves the two apart
    window.history.replaceState({}, '', '/blocked');
    const prefetchRoute = spyPrefetchRoute();
    const view = await renderApp(
      <RouterContext
        value={{
          route: { path: '/start', query: '', hash: '' },
          changeRoute: vi.fn(async () => {}),
        }}
      >
        <Link to="/start#target" unstable_prefetchOnEnter={{}}>
          shown
        </Link>
        <Link to="/blocked#target" unstable_prefetchOnEnter={{}}>
          in the url
        </Link>
      </RouterContext>,
    );

    const links = view.container.querySelectorAll('a');
    links[0]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(prefetchRoute).not.toHaveBeenCalled();

    links[1]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(prefetchRoute).toHaveBeenCalledWith(
      { path: '/blocked', query: '', hash: '#target' },
      {},
    );

    view.unmount();
  });

  // The instant shell: a cached prefetch is the navigation's data source,
  // while the eager merge paints the static shell and the base.
  const instantNavElements = (etags: Record<string, unknown> = {}) => ({
    [unstable_getRouteSlotId('/start')]: <div>start</div>,
    [unstable_getRouteSlotId('/next')]: <div>next</div>,
    [ROUTE_ID]: ['/start', ''],
    [IS_STATIC_ID]: false,
    [ETAGS_ID]: {
      // mark /next's route slot static so the instant branch engages
      [unstable_getRouteSlotId('/next')]: IMMUTABLE_ETAG,
      ...etags,
    },
  });

  test('instant Link commits a known static route without refetching', async () => {
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: (
          <Link to="/start?updated=1" unstable_instant>
            update query
          </Link>
        ),
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: true,
      },
    );

    try {
      await act(async () => {
        view.container.querySelector('a')?.click();
        await flush();
      });

      expect(window.location.search).toBe('?updated=1');
      expect(getRefetchMock()).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  test('instant Link still pending when it cannot paint from cache', async () => {
    const navigation = createDeferred<Record<string, unknown>>();
    const refetch = vi.fn<RefetchInner>(() => navigation.promise);
    installRefetch(refetch);
    window.history.replaceState({}, '', '/one');

    const PendingProbe = () => {
      const { pending } = useNavigationStatus();
      return pending ? (
        <div data-testid="pending">Pending</div>
      ) : (
        <div data-testid="not-pending">Idle</div>
      );
    };

    const view = await renderRouter(
      { initialRoute: { path: '/one', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/one')]: (
          <>
            <h1>Page 1</h1>
            <Link to="/two" unstable_instant>
              Go to two
              <PendingProbe />
            </Link>
          </>
        ),
        [unstable_getRouteSlotId('/two')]: <h1>Page 2</h1>,
        [ROUTE_ID]: ['/one', ''],
        [IS_STATIC_ID]: false,
      },
    );

    try {
      const has = (testid: string) =>
        view.container.querySelector(`[data-testid="${testid}"]`) !== null;

      expect(has('not-pending')).toBe(true);

      const link = Array.from(view.container.querySelectorAll('a')).find((anchor) =>
        anchor.textContent?.includes('Go to two'),
      ) as HTMLAnchorElement | undefined;
      if (!link) {
        throw new Error('expected link');
      }
      await act(async () => {
        link.dispatchEvent(
          new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            button: 0,
          }),
        );
      });
      await flush();

      expect(refetch).toHaveBeenCalledTimes(1);
      expect(has('pending')).toBe(true);
      expect(has('not-pending')).toBe(false);
      expect(view.container.textContent).toContain('Page 1');

      await act(async () => {
        navigation.resolve({
          [unstable_getRouteSlotId('/two')]: <h1>Page 2</h1>,
          [ROUTE_ID]: ['/two', ''],
          [IS_STATIC_ID]: false,
        });
        await flush();
      });

      expect(view.container.textContent).toContain('Page 2');
      expect(has('pending')).toBe(false);
    } finally {
      view.unmount();
    }
  });

  test('instant hash-only Link does not fetch and lands on the hash', async () => {
    window.history.replaceState({}, '', '/one');

    const PendingProbe = () => {
      const { pending } = useNavigationStatus();
      return pending ? (
        <div data-testid="pending">Pending</div>
      ) : (
        <div data-testid="not-pending">Idle</div>
      );
    };

    const view = await renderRouter(
      { initialRoute: { path: '/one', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/one')]: (
          <>
            <h1>Page 1</h1>
            <Link to="/one#target" unstable_instant>
              Jump
              <PendingProbe />
            </Link>
          </>
        ),
        [ROUTE_ID]: ['/one', ''],
        [IS_STATIC_ID]: false,
      },
    );

    try {
      const has = (testid: string) =>
        view.container.querySelector(`[data-testid="${testid}"]`) !== null;

      expect(has('not-pending')).toBe(true);

      const link = Array.from(view.container.querySelectorAll('a')).find((anchor) =>
        anchor.textContent?.includes('Jump'),
      ) as HTMLAnchorElement | undefined;
      if (!link) {
        throw new Error('expected link');
      }
      await act(async () => {
        link.dispatchEvent(
          new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            button: 0,
          }),
        );
      });
      await flush();

      expect(has('pending')).toBe(false);
      expect(has('not-pending')).toBe(true);
      expect(window.location.hash).toBe('#target');
      expect(getRefetchMock()).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  test('superseding a painted instant navigation aborts its response', async () => {
    const slow = createDeferred<Record<string, unknown>>();
    const refetch = vi
      .fn<RefetchInner>()
      .mockImplementationOnce(() => slow.promise)
      .mockResolvedValueOnce({
        [ROUTE_ID]: ['/next', ''],
        [IS_STATIC_ID]: false,
      });
    installRefetch(refetch);

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        ...instantNavElements({
          [unstable_getRouteSlotId('/slow')]: IMMUTABLE_ETAG,
        }),
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/slow')]: <Probe />,
        [unstable_getRouteSlotId('/next')]: <Probe />,
      },
    );

    try {
      if (!capture.router) {
        throw new Error('router not initialized');
      }

      let superseded: Promise<void> | undefined;
      await act(async () => {
        superseded = capture.router!.push('/slow', {
          unstable_instant: true,
        });
        await flush();
      });
      const firstSignal = refetch.mock.calls[0]![2]!.signal!;
      expect(capture.router.path).toBe('/slow');

      await act(async () => {
        await capture.router!.push('/next');
        await flush();
      });

      expect(firstSignal.aborted).toBe(true);
      expect(capture.router.path).toBe('/next');

      await act(async () => {
        slow.resolve({ [ROUTE_ID]: ['/slow', ''], [IS_STATIC_ID]: false });
        await superseded;
        await flush();
      });
      expect(capture.router.path).toBe('/next');
    } finally {
      slow.resolve({ [ROUTE_ID]: ['/slow', ''], [IS_STATIC_ID]: false });
      view.unmount();
    }
  });

  test('an instant navigation superseded by a navigation unstable_onSuperseded starts does not paint', async () => {
    const slow = createDeferred<Record<string, unknown>>();
    installRefetch(
      vi.fn<RefetchInner>(async (rscPath) =>
        rscPath === unstable_encodeRoutePath('/slow') ? slow.promise : {},
      ),
    );
    const capture = { router: null as RouterApi | null };
    const painted: string[] = [];
    const Probe = () => {
      const router = useRouter() as unknown as RouterApi;
      capture.router = router;
      painted.push(router.path);
      return null;
    };
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        ...instantNavElements({
          [unstable_getRouteSlotId('/instant')]: IMMUTABLE_ETAG,
        }),
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/instant')]: <Probe />,
        [unstable_getRouteSlotId('/again')]: <Probe />,
      },
    );

    try {
      let again!: Promise<void>;
      await act(async () => {
        const superseded = capture.router!.push('/slow', {
          unstable_onSuperseded: () => {
            again = capture.router!.push('/again');
          },
        });
        const instant = capture.router!.push('/instant', {
          unstable_instant: true,
        });
        slow.resolve({});
        await Promise.all([superseded, instant, again]);
      });

      expect(painted).not.toContain('/instant');
      expect(capture.router!.path).toBe('/again');
    } finally {
      slow.resolve({});
      view.unmount();
    }
  });

  test('a painted instant navigation superseded while its response streams reports it', async () => {
    const slow = createDeferred<Record<string, unknown>>();
    installRefetch(
      vi.fn<RefetchInner>(async (rscPath) =>
        rscPath === unstable_encodeRoutePath('/slow') ? slow.promise : {},
      ),
    );
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        ...instantNavElements({
          [unstable_getRouteSlotId('/slow')]: IMMUTABLE_ETAG,
        }),
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/slow')]: <Probe />,
        [unstable_getRouteSlotId('/next')]: <Probe />,
      },
    );

    try {
      const onSuperseded = vi.fn();
      let superseded!: Promise<void>;
      await act(async () => {
        superseded = capture.router!.push('/slow', {
          unstable_instant: true,
          unstable_onSuperseded: onSuperseded,
        });
      });
      expect(capture.router!.path).toBe('/slow');
      expect(onSuperseded).not.toHaveBeenCalled();

      await act(async () => {
        await capture.router!.push('/next');
      });

      expect(capture.router!.path).toBe('/next');
      expect(onSuperseded).toHaveBeenCalledTimes(1);

      await act(async () => {
        slow.resolve({});
        await superseded;
      });
    } finally {
      slow.resolve({});
      view.unmount();
    }
  });

  test('instant nav reuses a prefetched response as data source and base', async () => {
    const refetch = vi.fn<RefetchInner>(async () => ({
      [ROUTE_ID]: ['/next', ''],
      [IS_STATIC_ID]: true,
    }));
    installRefetch(refetch);

    const shell = {
      [unstable_getRouteSlotId('/next')]: <div>next-shell</div>,
      [ROUTE_ID]: ['/next', ''],
      [IS_STATIC_ID]: true,
    };
    const shellPromise = resolvedThenable(shell);
    prefetchRsc.mockReturnValue(shellPromise);

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      ...instantNavElements(),
      [unstable_getRouteSlotId('/start')]: <Probe />,
    };

    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      elements,
    );
    if (!capture.router) {
      throw new Error('router not initialized');
    }

    // Warm the prefetch cache and let it settle.
    await act(async () => {
      capture.router!.prefetch('/next');
      await flush();
    });

    await act(async () => {
      await capture.router!.push('/next', { unstable_instant: true });
    });

    expect(refetch).not.toHaveBeenCalled();
    expect(testHoisted.instantMerges).toContainEqual(
      expect.objectContaining({
        overlay: expect.objectContaining({
          [ROUTE_ID]: ['/next', ''],
        }),
        pin: expect.any(Function),
        base: shell,
      }),
    );

    view.unmount();
  });

  test('instant nav paints the target and writes the url before the response', async () => {
    const pending = createDeferred<Record<string, unknown>>();
    const refetch = vi.fn<RefetchInner>(() => pending.promise);
    installRefetch(refetch);

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      ...instantNavElements(),
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [unstable_getRouteSlotId('/next')]: <Probe />,
    };

    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      elements,
    );
    if (!capture.router) {
      throw new Error('router not initialized');
    }

    let pushed: Promise<void> | undefined;
    await act(async () => {
      pushed = capture.router!.push('/next', { unstable_instant: true });
      await flush();
    });

    expect(window.location.pathname).toBe('/next');
    expect(capture.router?.path).toBe('/next');

    await act(async () => {
      pending.resolve({ [ROUTE_ID]: ['/next', ''], [IS_STATIC_ID]: true });
      await pushed;
      await flush();
    });

    expect(window.location.pathname).toBe('/next');

    view.unmount();
  });

  test('a failed instant nav keeps the attempted route and settled fetch baseline', async () => {
    window.history.replaceState({}, '', '/start?a=1#top');
    const pending = createDeferred<Record<string, unknown>>();
    const refetch = vi.fn<RefetchInner>(() => pending.promise);
    installRefetch(refetch);
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const historyPushSpy = vi.spyOn(window.history, 'pushState');
    const historyReplaceSpy = vi.spyOn(window.history, 'replaceState');
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      return;
    });
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    testHoisted.elements = {
      ...instantNavElements(),
      [ROUTE_ID]: ['/start', 'a=1'],
      root: (
        <>
          <Probe />
          <ErrorBoundary>
            <Children />
          </ErrorBoundary>
        </>
      ),
    };
    const view = await renderApp(
      <Router initialRoute={{ path: '/start', query: 'a=1', hash: '#top' }} />,
    );
    try {
      historyPushSpy.mockClear();
      historyReplaceSpy.mockClear();
      let navigation: Promise<void> | undefined;
      await act(async () => {
        navigation = capture.router!.push('/next?b=2#bottom', {
          unstable_instant: true,
        });
        await flush();
      });
      expect(capture.router).toMatchObject({
        path: '/next',
        query: 'b=2',
        hash: '#bottom',
      });
      scrollToSpy.mockClear();

      await act(async () => {
        pending.reject(new Error('offline'));
        await expect(navigation).rejects.toThrow('offline');
        await flush();
      });

      expect(capture.router).toMatchObject({
        path: '/next',
        query: 'b=2',
        hash: '#bottom',
      });
      expect(window.location.pathname).toBe('/next');
      expect(window.location.search).toBe('?b=2');
      expect(window.location.hash).toBe('#bottom');
      expect(historyPushSpy).toHaveBeenCalledTimes(1);
      expect(historyReplaceSpy).not.toHaveBeenCalled();
      expect(scrollToSpy).not.toHaveBeenCalled();
      expect(view.container.textContent).toContain('Caught an unexpected error');

      refetch.mockResolvedValueOnce({
        [ROUTE_ID]: ['/start', 'b=2'],
        [IS_STATIC_ID]: false,
      });
      await act(async () => {
        await capture.router!.push('/start?b=2').catch(() => {});
        await flush();
      });
      expect(refetch).toHaveBeenCalledTimes(2);
    } finally {
      consoleErrorSpy.mockRestore();
      historyPushSpy.mockRestore();
      historyReplaceSpy.mockRestore();
      scrollToSpy.mockRestore();
      view.unmount();
    }
  });

  test('an adopted instant landing does not merge a settle patch', async () => {
    const pending = createDeferred<Record<string, unknown>>();
    const refetch = vi.fn<RefetchInner>(() => pending.promise);
    installRefetch(refetch);
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const historyPushSpy = vi.spyOn(window.history, 'pushState');
    const historyReplaceSpy = vi.spyOn(window.history, 'replaceState');
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      return;
    });
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        ...instantNavElements(),
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/next')]: <Probe />,
      },
    );
    try {
      let pushed: Promise<void> | undefined;
      await act(async () => {
        pushed = capture.router!.push('/next', { unstable_instant: true });
        await flush();
      });
      expect(window.location.pathname).toBe('/next');
      expect(scrollToSpy).toHaveBeenCalled();
      historyPushSpy.mockClear();
      historyReplaceSpy.mockClear();
      scrollToSpy.mockClear();

      await act(async () => {
        pending.resolve({ [ROUTE_ID]: ['/next', ''], [IS_STATIC_ID]: true });
        await pushed;
        await flush();
      });

      expect(capture.router?.path).toBe('/next');
      expect(window.location.pathname).toBe('/next');
      expect(historyPushSpy).not.toHaveBeenCalled();
      expect(historyReplaceSpy).not.toHaveBeenCalled();
      expect(scrollToSpy).not.toHaveBeenCalled();
    } finally {
      historyPushSpy.mockRestore();
      historyReplaceSpy.mockRestore();
      scrollToSpy.mockRestore();
      view.unmount();
    }
  });

  test('a failed instant nav restores pre-paint route meta', async () => {
    const pending = createDeferred<Record<string, unknown>>();
    installRefetch(vi.fn<RefetchInner>(() => pending.promise));
    const capture = {
      router: null as RouterApi | null,
      routeId: undefined as unknown,
      isStatic: undefined as unknown,
    };
    const Probe = () => {
      const elements = use(useElementsPromise());
      capture.routeId = elements[ROUTE_ID];
      capture.isStatic = elements[IS_STATIC_ID];
      capture.router = useRouter() as unknown as RouterApi;
      return null;
    };
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    testHoisted.elements = {
      ...instantNavElements(),
      [ROUTE_ID]: ['/start', 'a=1'],
      [IS_STATIC_ID]: false,
      root: (
        <>
          <Probe />
          <ErrorBoundary>
            <Children />
          </ErrorBoundary>
        </>
      ),
    };
    const view = await renderApp(
      <Router initialRoute={{ path: '/start', query: 'a=1', hash: '' }} />,
    );
    try {
      let navigation: Promise<void> | undefined;
      await act(async () => {
        navigation = capture.router!.push('/next', { unstable_instant: true });
        await flush();
      });
      expect(capture.routeId).toEqual(['/next', '']);

      await act(async () => {
        pending.reject(new Error('offline'));
        await expect(navigation).rejects.toThrow('offline');
        await flush();
      });

      expect(capture.routeId).toEqual(['/start', 'a=1']);
      expect(capture.isStatic).toBe(false);
      expect(capture.router).toMatchObject({ path: '/next' });
    } finally {
      consoleErrorSpy.mockRestore();
      view.unmount();
    }
  });

  test('an instant nav to a static route keeps the query', async () => {
    // A static payload does not echo the query. The meta the eager pass pins
    // is the route being left, so without a refresh the record would call this
    // a server redirect and drop ?x=1 from the address bar.
    const refetch = vi.fn<RefetchInner>(async () => ({
      [ROUTE_ID]: ['/next', ''],
      [IS_STATIC_ID]: true,
    }));
    installRefetch(refetch);

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      ...instantNavElements(),
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [unstable_getRouteSlotId('/next')]: <Probe />,
    };

    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      elements,
    );
    if (!capture.router) {
      throw new Error('router not initialized');
    }

    await act(async () => {
      await capture.router!.push('/next?x=1', { unstable_instant: true });
      await flush();
      await flush();
    });

    expect(capture.router.path).toBe('/next');
    expect(capture.router.query).toBe('x=1');
    expect(window.location.pathname + window.location.search).toBe('/next?x=1');

    view.unmount();
  });

  test('an instant nav from a static route does not mark the target static', async () => {
    const pending = createDeferred<Record<string, unknown>>();
    const refetch = vi.fn<RefetchInner>(async () => ({
      [ROUTE_ID]: ['/next', ''],
      [IS_STATIC_ID]: false,
    }));
    refetch.mockImplementationOnce(() => pending.promise);
    installRefetch(refetch);

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      ...instantNavElements(),
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [unstable_getRouteSlotId('/next')]: <Probe />,
      // the route being left is static, the instant target is not
      [IS_STATIC_ID]: true,
    };

    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      elements,
    );
    if (!capture.router) {
      throw new Error('router not initialized');
    }

    // the instant commit lands before the response: /next's route id sits next
    // to /start's pinned static flag
    let pushed: Promise<void> | undefined;
    await act(async () => {
      pushed = capture.router!.push('/next', { unstable_instant: true });
      await flush();
    });
    await act(async () => {
      pending.resolve({ [ROUTE_ID]: ['/next', ''], [IS_STATIC_ID]: false });
      await pushed;
      await flush();
    });
    await act(async () => {
      await capture.router!.push('/start');
      await flush();
    });
    refetch.mockClear();
    await act(async () => {
      await capture.router!.push('/next');
      await flush();
    });

    expect(refetch).toHaveBeenCalledWith(
      unstable_encodeRoutePath('/next'),
      expect.any(URLSearchParams),
      expect.anything(),
    );

    view.unmount();
  });

  test('an instant static response is reused after it commits', async () => {
    const pending = createDeferred<Record<string, unknown>>();
    const refetch = vi
      .fn<RefetchInner>()
      .mockImplementationOnce(() => pending.promise)
      .mockResolvedValueOnce({
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      });
    installRefetch(refetch);

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        ...instantNavElements(),
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/next')]: <Probe />,
      },
    );
    if (!capture.router) {
      throw new Error('router not initialized');
    }

    let pushed: Promise<void> | undefined;
    await act(async () => {
      pushed = capture.router!.push('/next', { unstable_instant: true });
      await flush();
    });
    await act(async () => {
      pending.resolve({ [ROUTE_ID]: ['/next', ''], [IS_STATIC_ID]: true });
      await pushed;
      await flush();
    });
    await act(async () => {
      await capture.router!.push('/start');
      await flush();
    });
    expect(capture.router.path).toBe('/start');
    expect(window.location.pathname).toBe('/start');

    refetch.mockClear();
    await act(async () => {
      await capture.router!.push('/next');
      await flush();
    });

    expect(refetch).not.toHaveBeenCalled();
    expect(capture.router.path).toBe('/next');

    view.unmount();
  });

  // Adoption is not instant-gated: an in-flight prefetch is the data source
  // for both instant and non-instant navigations (avoids a duplicate fetch).
  for (const instant of [true, false] as const) {
    test(`${instant ? 'instant' : 'non-instant'} nav adopts an in-flight prefetch as its data source`, async () => {
      const refetch = vi.fn<RefetchInner>(async () => ({
        [ROUTE_ID]: ['/next', ''],
        [IS_STATIC_ID]: true,
      }));
      installRefetch(refetch);

      // Still in flight at navigation time: it started earlier than a fresh
      // request could, so the navigation adopts it instead of duplicating it.
      const pending = createDeferred<Record<string, unknown>>();
      prefetchRsc.mockReturnValue(pending.promise);

      const capture = { router: null as RouterApi | null };
      const Probe = makeProbe(capture);
      const elements = {
        ...instantNavElements(),
        [unstable_getRouteSlotId('/start')]: <Probe />,
      };

      const view = await renderRouter(
        { initialRoute: { path: '/start', query: '', hash: '' } },
        elements,
      );
      if (!capture.router) {
        throw new Error('router not initialized');
      }

      await act(async () => {
        capture.router!.prefetch('/next');
      });
      await act(async () => {
        const pushed = capture.router!.push(
          '/next',
          instant ? { unstable_instant: true } : undefined,
        );
        pending.resolve({ [ROUTE_ID]: ['/next', ''], [IS_STATIC_ID]: true });
        await pushed;
      });

      expect(refetch).not.toHaveBeenCalled();
      expect(window.location.pathname).toBe('/next');

      view.unmount();
    });
  }

  test('superseding a navigation releases an adopted prefetch', async () => {
    const pending = createDeferred<Record<string, unknown>>();
    prefetchRsc.mockReturnValue(pending.promise);
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/next')]: <Probe />,
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      },
    );
    try {
      await act(async () => {
        capture.router!.prefetch('/slow');
      });
      await act(async () => {
        const superseded = capture.router!.push('/slow');
        await Promise.resolve();
        const active = capture.router!.push('/next');
        await Promise.all([superseded, active]);
      });

      expect(capture.router?.path).toBe('/next');
    } finally {
      pending.resolve({});
      view.unmount();
    }
  });

  test('instant nav does not reuse a prefetch for a different query', async () => {
    const refetch = vi.fn<RefetchInner>(async () => ({
      [ROUTE_ID]: ['/next', ''],
      [IS_STATIC_ID]: true,
    }));
    installRefetch(refetch);

    const shell = {
      [unstable_getRouteSlotId('/next')]: <div>next-shell</div>,
      [ROUTE_ID]: ['/next', ''],
      [IS_STATIC_ID]: true,
    };
    prefetchRsc.mockReturnValue(resolvedThenable(shell));

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      ...instantNavElements(),
      [unstable_getRouteSlotId('/start')]: <Probe />,
    };

    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      elements,
    );
    if (!capture.router) {
      throw new Error('router not initialized');
    }

    // Prefetch the target for one query, then instant-navigate with another.
    await act(async () => {
      capture.router!.prefetch('/next?q=a');
      await flush();
    });
    await act(async () => {
      await capture.router!.push('/next?q=b', { unstable_instant: true });
    });

    // The q=a response must not become the q=b navigation's data source.
    // It may still ride along as the base: its statics cannot vary by query
    // and its dynamic slots are only served under a matching etag.
    expect(refetch).toHaveBeenCalledWith(
      unstable_encodeRoutePath('/next'),
      expect.any(URLSearchParams),
      expect.objectContaining({ unstable_base: shell }),
    );

    view.unmount();
  });

  test('mode once fetches a route only once per session', async () => {
    const shell = {
      [unstable_getRouteSlotId('/next')]: <div>next-shell</div>,
      [ETAGS_ID]: { [unstable_getRouteSlotId('/next')]: IMMUTABLE_ETAG },
      [ROUTE_ID]: ['/next', ''],
      [IS_STATIC_ID]: false,
    };
    prefetchRsc.mockReturnValue(resolvedThenable(shell));

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      ...instantNavElements(),
      [unstable_getRouteSlotId('/start')]: <Probe />,
    };

    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      elements,
    );
    if (!capture.router) {
      throw new Error('router not initialized');
    }

    await act(async () => {
      capture.router!.prefetch('/next', { mode: 'once' });
      await flush();
    });
    await act(async () => {
      // a repeat trigger, even for a different query, is deduped by rscPath
      capture.router!.prefetch('/next?q=a', { mode: 'once' });
      await flush();
    });

    expect(prefetchRsc).toHaveBeenCalledTimes(1);

    view.unmount();
  });

  test('the prefetch cache survives an unrelated re-render', async () => {
    const shell = {
      [unstable_getRouteSlotId('/next')]: <div>next-shell</div>,
      [ROUTE_ID]: ['/next', ''],
      [IS_STATIC_ID]: false,
    };
    prefetchRsc.mockReturnValue(resolvedThenable(shell));

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const bump = { fn: null as null | (() => void) };
    const Bump = () => {
      const [, setN] = useState(0);
      bump.fn = () => setN((n) => n + 1);
      return <Router initialRoute={{ path: '/start', query: '', hash: '' }} />;
    };
    testHoisted.elements = {
      ...instantNavElements(),
      [unstable_getRouteSlotId('/start')]: <Probe />,
    };
    const view = await renderApp(<Bump />);
    try {
      await act(async () => {
        capture.router!.prefetch('/next', { mode: 'once' });
        await flush();
      });
      await act(async () => {
        bump.fn!();
        await flush();
      });
      await act(async () => {
        capture.router!.prefetch('/next?q=a', { mode: 'once' });
        await flush();
      });

      // a per render manager would forget the first prefetch and fetch again
      expect(prefetchRsc).toHaveBeenCalledTimes(1);
    } finally {
      view.unmount();
    }
  });

  test('a repeat prefetch claims the stored response as its base', async () => {
    const first = {
      [unstable_getRouteSlotId('/next')]: <div>next-shell</div>,
      [ROUTE_ID]: ['/next', ''],
      [IS_STATIC_ID]: false,
    };
    prefetchRsc.mockReturnValue(resolvedThenable(first));

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      ...instantNavElements(),
      [unstable_getRouteSlotId('/start')]: <Probe />,
    };

    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      elements,
    );
    if (!capture.router) {
      throw new Error('router not initialized');
    }

    await act(async () => {
      capture.router!.prefetch('/next');
      await flush();
    });
    expect(prefetchRsc.mock.calls.at(0)?.[2]).toBeUndefined();

    await act(async () => {
      capture.router!.prefetch('/next?q=b');
      await flush();
    });
    expect(prefetchRsc.mock.calls.at(1)?.[2]).toEqual({
      unstable_base: expect.objectContaining({
        [unstable_getRouteSlotId('/next')]: expect.anything(),
      }),
    });

    view.unmount();
  });

  test('mode once dedupes concurrent prefetches by rscPath', async () => {
    const pending = createDeferred<Record<string, unknown>>();
    prefetchRsc.mockReturnValue(pending.promise);

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      ...instantNavElements(),
      [unstable_getRouteSlotId('/start')]: <Probe />,
    };

    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      elements,
    );
    if (!capture.router) {
      throw new Error('router not initialized');
    }

    await act(async () => {
      // the first request is still in flight when the second trigger fires
      capture.router!.prefetch('/next?q=a', { mode: 'once' });
      capture.router!.prefetch('/next?q=b', { mode: 'once' });
    });

    expect(prefetchRsc).toHaveBeenCalledTimes(1);

    view.unmount();
  });

  test('an evicted route can be warmed once again', async () => {
    // The store is bounded, so "once" holds while the route stays in it: a
    // route evicted by newer prefetches is fetched again on a later trigger.
    prefetchRsc.mockImplementation(((rscPath: string) =>
      resolvedThenable({
        [ROUTE_ID]: [rscPath, ''],
        [IS_STATIC_ID]: false,
      })) as never);

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      ...instantNavElements(),
      [unstable_getRouteSlotId('/start')]: <Probe />,
    };

    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      elements,
    );
    if (!capture.router) {
      throw new Error('router not initialized');
    }

    await act(async () => {
      for (let i = 0; i < PREFETCH_LIMIT_FOR_TEST + 1; i += 1) {
        capture.router!.prefetch(`/p${i}`, { mode: 'once' });
      }
      await flush();
    });
    expect(prefetchRsc).toHaveBeenCalledTimes(PREFETCH_LIMIT_FOR_TEST + 1);

    await act(async () => {
      // /p0 was evicted by the overflowing prefetches above
      capture.router!.prefetch('/p0', { mode: 'once' });
      await flush();
    });
    expect(prefetchRsc).toHaveBeenCalledTimes(PREFETCH_LIMIT_FOR_TEST + 2);

    view.unmount();
  });

  test('mode once retries after a failed prefetch', async () => {
    prefetchRsc
      .mockImplementationOnce(() => Promise.reject(new Error('network')))
      .mockReturnValueOnce(resolvedThenable({ [ROUTE_ID]: ['/next', ''], [IS_STATIC_ID]: false }));

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      ...instantNavElements(),
      [unstable_getRouteSlotId('/start')]: <Probe />,
    };

    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      elements,
    );
    if (!capture.router) {
      throw new Error('router not initialized');
    }

    await act(async () => {
      capture.router!.prefetch('/next', { mode: 'once' });
      await flush();
    });
    await act(async () => {
      capture.router!.prefetch('/next?q=b', { mode: 'once' });
      await flush();
    });

    expect(prefetchRsc).toHaveBeenCalledTimes(2);

    view.unmount();
  });

  test('prefetch honors a per-call ttl', async () => {
    prefetchRsc.mockReturnValue(
      resolvedThenable({ [ROUTE_ID]: ['/next', ''], [IS_STATIC_ID]: false }),
    );
    const now = Date.now();
    const dateNow = vi.spyOn(Date, 'now').mockReturnValue(now);

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      ...instantNavElements(),
      [unstable_getRouteSlotId('/start')]: <Probe />,
    };

    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      elements,
    );
    if (!capture.router) {
      throw new Error('router not initialized');
    }

    await act(async () => {
      capture.router!.prefetch('/next', { ttl: 100 });
      await flush();
    });
    await act(async () => {
      // within the ttl: deduped
      capture.router!.prefetch('/next', { ttl: 100 });
      await flush();
    });
    expect(prefetchRsc).toHaveBeenCalledTimes(1);

    dateNow.mockReturnValue(now + 200);
    await act(async () => {
      // after the ttl: fetched again
      capture.router!.prefetch('/next', { ttl: 100 });
      await flush();
    });
    expect(prefetchRsc).toHaveBeenCalledTimes(2);

    dateNow.mockRestore();
    view.unmount();
  });

  test('instant nav serves stored statics on a first visit', async () => {
    const refetch = vi.fn<RefetchInner>(async () => ({
      [ROUTE_ID]: ['/fresh', ''],
      [IS_STATIC_ID]: false,
    }));
    installRefetch(refetch);

    const freshSlotId = unstable_getRouteSlotId('/fresh');
    const shell = {
      [freshSlotId]: <div>fresh-shell</div>,
      [ETAGS_ID]: { [freshSlotId]: IMMUTABLE_ETAG },
      [ROUTE_ID]: ['/fresh', ''],
      [IS_STATIC_ID]: false,
    };
    prefetchRsc.mockReturnValue(resolvedThenable(shell));
    const now = Date.now();
    const dateNow = vi.spyOn(Date, 'now').mockReturnValue(now);

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    // /fresh has no static etag in the live elements, so the instant gate
    // can only pass through the store
    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [freshSlotId]: <div>fresh-live</div>,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };

    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      elements,
    );
    if (!capture.router) {
      throw new Error('router not initialized');
    }

    await act(async () => {
      capture.router!.prefetch('/fresh', { ttl: 100 });
      await flush();
    });
    // the prefetched response expires; the learned statics do not
    dateNow.mockReturnValue(now + 200);
    await act(async () => {
      await capture.router!.push('/fresh', { unstable_instant: true });
    });

    expect(refetch).toHaveBeenCalledWith(
      unstable_encodeRoutePath('/fresh'),
      expect.any(URLSearchParams),
      expect.objectContaining({ unstable_base: expect.any(Object) }),
    );
    const refetchBase = refetch.mock.calls.at(-1)?.[2]?.unstable_base ?? {};
    expect(collectEtags(refetchBase)).toEqual({
      [freshSlotId]: IMMUTABLE_ETAG,
    });
    const swrBase = testHoisted.instantMerges.find((merge) => merge.base)?.base ?? {};
    expect(collectEtags(swrBase)).toEqual({ [freshSlotId]: IMMUTABLE_ETAG });

    dateNow.mockRestore();
    view.unmount();
  });

  test('popstate honors route interceptor return false', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);

    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [unstable_getRouteSlotId('/blocked')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
        unstable_routeInterceptor: () => false,
      },
      elements,
    );

    window.history.pushState({}, '', '/blocked');
    window.dispatchEvent(new PopStateEvent('popstate'));

    expect(getRefetchMock()).not.toHaveBeenCalled();
    expect(capture.router?.path).toBe('/start');

    view.unmount();
  });

  test('popstate can rewrite the route via interceptor', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);

    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [unstable_getRouteSlotId('/intercepted')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
        unstable_routeInterceptor: () => ({
          path: '/intercepted',
          query: 'from=interceptor',
          hash: '',
        }),
      },
      elements,
    );

    window.history.pushState({}, '', '/ignored');
    const historyLength = window.history.length;
    window.dispatchEvent(new PopStateEvent('popstate'));
    await flush();

    expect(getRefetchMock()).toHaveBeenCalledWith(
      unstable_encodeRoutePath('/intercepted'),
      expect.any(URLSearchParams),
      expect.anything(),
    );
    expect(capture.router?.path).toBe('/intercepted');
    expect(capture.router?.query).toBe('from=interceptor');
    expect(window.location.pathname + window.location.search).toBe('/intercepted?from=interceptor');
    expect(window.history.length).toBe(historyLength);

    view.unmount();
  });

  test('reload leaves the url the browser has alone', async () => {
    // the same round trip that popstate must not suffer: a trailing slash and
    // a percent encoded space do not survive parseRoute + getRouteUrl
    window.history.replaceState({}, '', '/start/?q=hello%20world');
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);

    const view = await renderRouter(
      { initialRoute: { path: '/start', query: 'q=hello+world', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [ROUTE_ID]: ['/start', 'q=hello+world'],
        [IS_STATIC_ID]: false,
      },
    );

    await act(async () => {
      await capture.router!.reload();
      await flush();
    });

    expect(window.location.pathname + window.location.search).toBe('/start/?q=hello%20world');
    expect(getRefetchMock()).toHaveBeenCalledTimes(1);

    view.unmount();
  });

  test('popstate leaves the url the browser restored alone', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      return;
    });

    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: true,
    };

    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      elements,
    );

    try {
      // a trailing slash and a percent-encoded space both survive the round trip
      // through parseRoute, which the address bar must not be rewritten with
      window.history.pushState({}, '', '/start/?q=hello%20world');
      await act(async () => {
        window.dispatchEvent(new PopStateEvent('popstate'));
        await flush();
      });

      expect(window.location.pathname + window.location.search).toBe('/start/?q=hello%20world');
      expect(capture.router?.query).toBe('q=hello+world');
      // query-only popstate must not scroll (#1959)
      expect(scrollToSpy).not.toHaveBeenCalled();
    } finally {
      scrollToSpy.mockRestore();
      view.unmount();
    }
  });

  test('a server rewrite drops the requested hash from the committed route', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const refetch = vi.fn<RefetchInner>(async () => ({
      [ROUTE_ID]: ['/z', ''],
      [IS_STATIC_ID]: false,
    }));
    installRefetch(refetch);
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [unstable_getRouteSlotId('/z')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      elements,
    );
    try {
      // asked for a hash, but the server answered with a different route
      await act(async () => {
        await capture.router!.push('/y#frag');
        await flush();
      });
      expect(capture.router?.path).toBe('/z');
      expect(window.location.hash).toBe('');
      scrollToSpy.mockClear();

      window.history.pushState({}, '', '/z');
      await act(async () => {
        window.dispatchEvent(new PopStateEvent('popstate'));
        await flush();
      });

      // nothing moved, so the requested '#frag' must not still count as committed
      expect(scrollToSpy).not.toHaveBeenCalled();
    } finally {
      scrollToSpy.mockRestore();
      view.unmount();
    }
  });

  test('popstate that lands on another route moves the url with it', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const refetch = vi.fn<RefetchInner>(async () => ({
      [ROUTE_ID]: ['/new', ''],
      [IS_STATIC_ID]: false,
    }));
    installRefetch(refetch);

    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [unstable_getRouteSlotId('/new')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };

    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      elements,
    );

    // the browser restored /old, but the server redirects it to /new
    window.history.pushState({}, '', '/old');
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
      await flush();
    });

    expect(capture.router?.path).toBe('/new');
    expect(window.location.pathname).toBe('/new');

    view.unmount();
  });

  test('popstate scrolls to hash target with instant behavior for new path', async () => {
    const elements = {
      [unstable_getRouteSlotId('/start')]: <div>start</div>,
      [unstable_getRouteSlotId('/next')]: <div>next</div>,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };

    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      return;
    });
    const restoreScrollY = stubScrollY(100);
    const hashTarget = document.createElement('div');
    hashTarget.id = 'target';
    const getBoundingClientRectSpy = vi
      .spyOn(hashTarget, 'getBoundingClientRect')
      .mockReturnValue({ top: 40 } as DOMRect);
    document.body.append(hashTarget);

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      elements,
    );
    try {
      window.history.pushState({}, '', '/next#target');
      window.dispatchEvent(new PopStateEvent('popstate'));
      await flush();

      expect(scrollToSpy).toHaveBeenCalledWith({
        left: 0,
        top: 140,
        behavior: 'instant',
      });
    } finally {
      view.unmount();
      getBoundingClientRectSpy.mockRestore();
      hashTarget.remove();
      restoreScrollY();
    }
  });

  test('popstate path change scrolls to top with instant behavior when hash target is missing', async () => {
    const elements = {
      [unstable_getRouteSlotId('/start')]: <div>start</div>,
      [unstable_getRouteSlotId('/next')]: <div>next</div>,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };

    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      return;
    });

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      elements,
    );
    try {
      window.history.pushState({}, '', '/next#missing');
      window.dispatchEvent(new PopStateEvent('popstate'));
      await flush();

      expect(scrollToSpy).toHaveBeenCalledWith({
        left: 0,
        top: 0,
        behavior: 'instant',
      });
    } finally {
      view.unmount();
    }
  });

  test('popstate hash-only transition commits hash without refetch', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      elements,
    );
    try {
      window.history.pushState({}, '', '/start#missing');
      window.dispatchEvent(new PopStateEvent('popstate'));
      await flush();

      expect(capture.router?.path).toBe('/start');
      expect(capture.router?.hash).toBe('#missing');
      // same-path hash-only back/forward stays on the client
      expect(getRefetchMock()).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  test('newer navigation aborts previous in-flight route fetch', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    let firstSignal: AbortSignal | undefined;
    const fetchSpy = vi.fn<typeof fetch>((_input, init = {}) => {
      const signal = init.signal as AbortSignal | undefined;
      if (!firstSignal) {
        firstSignal = signal;
        return new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener(
            'abort',
            () => {
              reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
            },
            { once: true },
          );
        });
      }
      return Promise.resolve(new Response(null, { status: 200 }));
    });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(fetchSpy as typeof fetch);
    const refetch = vi.fn(
      async (_rscPath: string, _rscParams?: unknown, options?: { signal?: AbortSignal }) => {
        await fetch('http://localhost/rsc', options?.signal ? { signal: options.signal } : {});
        return {};
      },
    );
    installRefetch(refetch as unknown as MockedRefetch);

    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [unstable_getRouteSlotId('/next')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
      foo: true,
    };

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      elements,
    );
    try {
      if (!capture.router) {
        throw new Error('router not initialized');
      }

      const firstPromise = capture.router.push('/next');
      await Promise.resolve();
      const secondPromise = capture.router.push('/start?x=2');
      await secondPromise;
      await firstPromise;
      await flush();

      expect(refetch).toHaveBeenCalledTimes(2);
      expect(firstSignal?.aborted).toBe(true);
      expect(capture.router.path).toBe('/start');
      expect(capture.router.query).toBe('x=2');
    } finally {
      view.unmount();
      fetchMock.mockRestore();
    }
  });

  test('an instant nav scrolls once, not again when the response lands', async () => {
    let land: (() => void) | undefined;
    const refetch = vi.fn<RefetchInner>(
      () =>
        new Promise((resolve) => {
          land = () =>
            resolve({
              [ROUTE_ID]: ['/next', ''],
              [IS_STATIC_ID]: false,
            });
        }),
    );
    installRefetch(refetch);
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        ...instantNavElements(),
        [unstable_getRouteSlotId('/start')]: <Probe />,
      },
    );
    try {
      const pushed = capture.router!.push('/next', {
        unstable_instant: true,
      });
      await act(async () => {
        await flush();
      });
      await act(async () => {
        land!();
        await pushed;
        await flush();
      });

      // the shell commit scrolls; the response landing must not scroll again
      expect(scrollToSpy).toHaveBeenCalledTimes(1);
    } finally {
      scrollToSpy.mockRestore();
      view.unmount();
    }
  });

  test('an instant nav whose response rewrites the route pushes once', async () => {
    let land: (() => void) | undefined;
    const refetch = vi.fn<RefetchInner>(
      () =>
        new Promise((resolve) => {
          land = () =>
            resolve({
              [ROUTE_ID]: ['/streamed', ''],
              [IS_STATIC_ID]: false,
            });
        }),
    );
    installRefetch(refetch);

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        ...instantNavElements(),
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/streamed')]: <Probe />,
      },
    );
    const historyPushSpy = vi.spyOn(window.history, 'pushState');
    const historyReplaceSpy = vi.spyOn(window.history, 'replaceState');
    try {
      // commits the requested url first, then the response moves the route
      const pushed = capture.router!.push('/next', {
        unstable_instant: true,
      });
      await act(async () => {
        await flush();
      });
      await act(async () => {
        land!();
        await pushed;
        await flush();
      });

      expect(capture.router?.path).toBe('/streamed');
      expect(window.location.pathname).toBe('/streamed');
      // the second reconcile must replace the entry it already pushed
      expect(historyPushSpy).toHaveBeenCalledTimes(1);
      expect(String(historyReplaceSpy.mock.lastCall?.[2])).toContain('/streamed');
    } finally {
      historyReplaceSpy.mockRestore();
      historyPushSpy.mockRestore();
      view.unmount();
    }
  });

  test('an immediately resolved instant redirect retains its query after a static action response', async () => {
    installRefetch(
      vi.fn<RefetchInner>(async () => ({
        [ROUTE_ID]: ['/login', 'callbackUrl=%2Fguarded'],
        [IS_STATIC_ID]: true,
      })),
    );
    const capture = { router: null as RouterApi | null };
    let mergeElements: ReturnType<typeof useMergeElements> | undefined;
    const Probe = () => {
      capture.router = useRouter();
      mergeElements = useMergeElements();
      return null;
    };
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        ...instantNavElements(),
        [unstable_getRouteSlotId('/start')]: <Probe />,
        [unstable_getRouteSlotId('/login')]: <Probe />,
      },
    );
    const historyPushSpy = vi.spyOn(window.history, 'pushState');
    try {
      await act(async () => {
        await capture.router!.push('/next', { unstable_instant: true });
        await flush();
      });
      expect(capture.router!.path).toBe('/login');
      expect(capture.router!.query).toBe('callbackUrl=%2Fguarded');
      expect(historyPushSpy).toHaveBeenCalledTimes(1);

      await act(async () => {
        const elements = {
          [ROUTE_ID]: ['/login', ''],
          [IS_STATIC_ID]: true,
        };
        await testHoisted.emitActionElements(elements);
        await mergeElements!(elements);
        await flush();
      });
      expect(capture.router!.query).toBe('callbackUrl=%2Fguarded');
      expect(window.location.search).toBe('?callbackUrl=%2Fguarded');
      expect(historyPushSpy).toHaveBeenCalledTimes(1);
    } finally {
      historyPushSpy.mockRestore();
      view.unmount();
    }
  });

  test('changeRoute applies route rewrite from refetch result', async () => {
    const refetch = vi.fn<RefetchInner>(async () => ({
      [ROUTE_ID]: ['/streamed', 'x=1'],
      [IS_STATIC_ID]: false,
    }));
    installRefetch(refetch);

    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [unstable_getRouteSlotId('/next')]: <Probe />,
      [unstable_getRouteSlotId('/streamed')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
      foo: true,
    };
    const historyPushSpy = vi.spyOn(window.history, 'pushState');

    const view = await renderRouter(
      {
        initialRoute: { path: '/start', query: '', hash: '' },
      },
      elements,
    );
    if (!capture.router) {
      throw new Error('router not initialized');
    }

    await capture.router.push('/next?from=push');
    await flush();

    expect(refetch).toHaveBeenCalledTimes(1);
    expect(refetch.mock.calls[0]?.[0]).toBe(unstable_encodeRoutePath('/next'));
    const refetchParams = refetch.mock.calls[0]?.[1] as URLSearchParams;
    expect(refetchParams.get('query')).toBe('from=push');
    expect(capture.router.path).toBe('/streamed');
    expect(capture.router.query).toBe('x=1');

    const streamedPushes = historyPushSpy.mock.calls.filter((call) => {
      const target = call[2];
      const url = target instanceof URL ? target : new URL(String(target), window.location.origin);
      return url.pathname === '/streamed';
    });
    expect(streamedPushes).toHaveLength(1);

    view.unmount();
  });

  test('a retry after a failed navigation fetches again', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const refetch = vi.fn<RefetchInner>(async () => ({}));
    refetch.mockRejectedValueOnce(new Error('boom'));
    installRefetch(refetch);

    // an error boundary in the root layout, the documented pattern: the
    // router keeps rendering after a navigation fails
    testHoisted.elements = {
      root: (
        <ErrorBoundary>
          <Children />
        </ErrorBoundary>
      ),
      [unstable_getRouteSlotId('/list')]: <Probe />,
      [ROUTE_ID]: ['/list', ''],
      [IS_STATIC_ID]: false,
    };
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = await renderApp(<Router initialRoute={{ path: '/list', query: '', hash: '' }} />);
    try {
      await act(async () => {
        await capture.router!.push('/detail?id=5').catch(() => {});
        await flush();
      });
      refetch.mockClear();

      // the failed navigation must not make /list?id=5 look already loaded
      await act(async () => {
        await capture.router!.push('/list?id=5').catch(() => {});
        await flush();
      });

      expect(refetch).toHaveBeenCalledTimes(1);
    } finally {
      consoleErrorSpy.mockRestore();
      view.unmount();
    }
  });

  test('a reload retries a failed navigation and replaces a pending retry', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const refetch = vi.fn<RefetchInner>(async () => ({}));
    installRefetch(refetch);

    testHoisted.elements = {
      root: (
        <ErrorBoundary>
          <Children />
        </ErrorBoundary>
      ),
      [unstable_getRouteSlotId('/list')]: <Probe />,
      [ROUTE_ID]: ['/list', ''],
      [IS_STATIC_ID]: false,
    };
    let release!: (elements: Record<string, unknown>) => void;
    const stalled = new Promise<Record<string, unknown>>((resolve) => {
      release = resolve;
    });
    refetch.mockRejectedValueOnce(new Error('boom')).mockReturnValueOnce(stalled);
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = await renderApp(<Router initialRoute={{ path: '/list', query: '', hash: '' }} />);
    try {
      await act(async () => {
        await capture.router!.push('/detail').catch(() => {
          void capture.router!.reload();
        });
        await flush();
        await capture.router!.reload();
      });

      expect(refetch).toHaveBeenCalledTimes(3);
    } finally {
      await act(async () => release({}));
      consoleErrorSpy.mockRestore();
      view.unmount();
    }
  });

  test('a reload does not cancel a navigation back from a failed one', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const refetch = vi.fn<RefetchInner>(async () => ({}));
    refetch.mockRejectedValueOnce(new Error('boom'));
    installRefetch(refetch);

    testHoisted.elements = {
      root: (
        <ErrorBoundary>
          <Children />
        </ErrorBoundary>
      ),
      [unstable_getRouteSlotId('/list')]: <Probe />,
      [ROUTE_ID]: ['/list', ''],
      [IS_STATIC_ID]: false,
    };
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = await renderApp(<Router initialRoute={{ path: '/list', query: '', hash: '' }} />);
    try {
      await act(async () => {
        await capture.router!.push('/detail').catch(() => {});
        await flush();
      });
      await act(async () => {
        void capture.router!.push('/list');
        await capture.router!.reload();
      });

      expect(refetch).toHaveBeenCalledOnce();
      expect(window.location.pathname).toBe('/list');
    } finally {
      consoleErrorSpy.mockRestore();
      view.unmount();
    }
  });

  test('a retry from a still mounted nav after a failure fetches again', async () => {
    const capture = { router: null as RouterApi | null };
    const navCapture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const NavProbe = makeProbe(navCapture);
    const refetch = vi.fn<RefetchInner>(async () => ({}));
    refetch.mockRejectedValueOnce(new Error('boom'));
    installRefetch(refetch);

    testHoisted.elements = {
      root: (
        <>
          <NavProbe />
          <ErrorBoundary>
            <Children />
          </ErrorBoundary>
        </>
      ),
      [unstable_getRouteSlotId('/list')]: <Probe />,
      [ROUTE_ID]: ['/list', ''],
      [IS_STATIC_ID]: false,
    };
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = await renderApp(<Router initialRoute={{ path: '/list', query: '', hash: '' }} />);
    try {
      await act(async () => {
        await navCapture.router!.push('/detail?id=5').catch(() => {});
        await flush();
      });
      refetch.mockClear();

      await act(async () => {
        await navCapture.router!.push('/list?id=5').catch(() => {});
        await flush();
      });

      expect(refetch).toHaveBeenCalledTimes(1);
    } finally {
      consoleErrorSpy.mockRestore();
      view.unmount();
    }
  });

  test('an instant nav does not chase a hash target that arrives later', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const nextSlotId = unstable_getRouteSlotId('/next');
    let land: (() => void) | undefined;
    const refetch = vi.fn<RefetchInner>(
      () =>
        new Promise((resolve) => {
          land = () =>
            resolve({
              extra: <div id="target">target</div>,
              [ROUTE_ID]: ['/next', ''],
              [IS_STATIC_ID]: false,
            });
        }),
    );
    installRefetch(refetch);
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const restoreScrollY = stubScrollY(100);
    const getBoundingClientRectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        return { top: this.id === 'target' ? 40 : 0 } as DOMRect;
      });
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: <Probe />,
        // the cached shell paints without #target; it streams in after
        [nextSlotId]: (
          <>
            <Probe />
            <Slot id="extra" />
          </>
        ),
        extra: <div>placeholder</div>,
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
        [ETAGS_ID]: { [nextSlotId]: IMMUTABLE_ETAG },
      },
    );
    try {
      document.body.append(view.container);
      const pushed = capture.router!.push('/next#target', {
        unstable_instant: true,
      });
      await act(async () => {
        await flush();
      });
      // the path changed and the target was missing, so it went to the top
      expect(scrollToSpy).toHaveBeenCalledTimes(1);
      expect(scrollToSpy).toHaveBeenLastCalledWith({
        left: 0,
        top: 0,
        behavior: 'instant',
      });

      await act(async () => {
        land!();
        await pushed;
        await flush();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(document.getElementById('target')).not.toBeNull();
      expect(scrollToSpy).toHaveBeenCalledTimes(1);
    } finally {
      view.container.remove();
      view.unmount();
      getBoundingClientRectSpy.mockRestore();
      scrollToSpy.mockRestore();
      restoreScrollY();
    }
  });

  test('an unrelated element merge does not scroll or push again', async () => {
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const refetch = vi.fn<RefetchInner>(async () => ({}));
    installRefetch(refetch);
    const MergeButton = () => {
      const fetchRsc = useFetchRsc();
      const mergeElements = useMergeElements();
      return (
        <button
          data-testid="merge-sidebar"
          onClick={() => void mergeElements(fetchRsc('sidebar'))}
        />
      );
    };
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const pushSpy = vi.spyOn(window.history, 'pushState');
    const view = await renderRouter(
      { initialRoute: { path: '/start', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/start')]: (
          <>
            <Probe />
            <MergeButton />
          </>
        ),
        [unstable_getRouteSlotId('/b')]: (
          <>
            <Probe />
            <MergeButton />
          </>
        ),
        [ROUTE_ID]: ['/start', ''],
        [IS_STATIC_ID]: false,
      },
    );
    try {
      await act(async () => {
        await capture.router!.push('/b');
        await flush();
      });
      expect(scrollToSpy).toHaveBeenCalledTimes(1);
      expect(pushSpy).toHaveBeenCalledTimes(1);
      // this merge suspends the root, so React replays the layout effect for
      // a state it has already applied
      refetch.mockResolvedValueOnce({ 'sidebar:/': <div>fresh</div> });
      await act(async () => {
        view.container.querySelector<HTMLButtonElement>('[data-testid="merge-sidebar"]')?.click();
        await flush();
      });
      expect(scrollToSpy).toHaveBeenCalledTimes(1);
      expect(pushSpy).toHaveBeenCalledTimes(1);
    } finally {
      scrollToSpy.mockRestore();
      pushSpy.mockRestore();
      view.unmount();
    }
  });

  test('a network error stays an error instead of leaving the app', async () => {
    const replaceLocationSpy = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    const refetch = vi.fn<RefetchInner>(async () => ({}));
    // the shape checkStatus gives a network failure
    refetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    installRefetch(refetch);

    testHoisted.elements = {
      [unstable_getRouteSlotId('/start')]: <Probe />,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = await renderApp(
      <ErrorBoundary>
        <Router initialRoute={{ path: '/start', query: '', hash: '' }} />
      </ErrorBoundary>,
    );
    try {
      if (!capture.router) {
        throw new Error('router not initialized');
      }
      await act(async () => {
        await expect(capture.router!.push('/protected')).rejects.toThrow('Failed to fetch');
        await flush();
      });
      expect(replaceLocationSpy).not.toHaveBeenCalled();
      expect(view.container.textContent).toContain('Caught an unexpected error');
    } finally {
      consoleErrorSpy.mockRestore();
      replaceLocationSpy.mockRestore();
      view.unmount();
    }
  });

  test('useNavigationStatus pending stays until the new route client async resolves', async () => {
    // The next route's data resolves immediately, but a client component in it
    // suspends with no data fetch. Pending must persist until that resolves,
    // proving it tracks the navigation transition, not just data loading.
    const clientDelay = createDeferred<void>();
    const ClientSuspends = () => {
      use(clientDelay.promise);
      return <h1>Page 2</h1>;
    };
    const PendingProbe = () => {
      const { pending } = useNavigationStatus();
      return pending ? (
        <div data-testid="pending">Pending</div>
      ) : (
        <div data-testid="not-pending">Idle</div>
      );
    };
    const refetch = vi.fn<RefetchInner>(async () => ({
      [ROUTE_ID]: ['/two', ''],
      [IS_STATIC_ID]: false,
    }));
    installRefetch(refetch);
    window.history.replaceState({}, '', '/one');

    const view = await renderRouter(
      { initialRoute: { path: '/one', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/one')]: (
          <>
            <h1>Page 1</h1>
            <Link to="/two">
              Go to two
              <PendingProbe />
            </Link>
          </>
        ),
        [unstable_getRouteSlotId('/two')]: <ClientSuspends />,
        [ROUTE_ID]: ['/one', ''],
        [IS_STATIC_ID]: false,
      },
    );

    try {
      const has = (testid: string) =>
        view.container.querySelector(`[data-testid="${testid}"]`) !== null;

      expect(has('not-pending')).toBe(true);
      expect(has('pending')).toBe(false);

      const link = Array.from(view.container.querySelectorAll('a')).find((anchor) =>
        anchor.textContent?.includes('Go to two'),
      ) as HTMLAnchorElement | undefined;
      if (!link) {
        throw new Error('expected link');
      }
      await act(async () => {
        link.dispatchEvent(
          new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            button: 0,
          }),
        );
      });
      await flush();

      // Data is ready, but the client component is still suspended.
      expect(refetch).toHaveBeenCalledTimes(1);
      expect(has('pending')).toBe(true);
      expect(has('not-pending')).toBe(false);
      expect(view.container.textContent).not.toContain('Page 2');

      // Resolve the client-only async; the transition settles and commits the
      // new page (the old page, with its Link and indicators, unmounts).
      await act(async () => {
        clientDelay.resolve();
        await flush();
      });

      expect(has('pending')).toBe(false);
      expect(view.container.textContent).toContain('Page 2');
    } finally {
      view.unmount();
    }
  });

  test('a suspended static destination is fetched again when superseded', async () => {
    const clientDelay = createDeferred<void>();
    const secondNavigation = createDeferred<Record<string, unknown>>();
    const ClientSuspends = () => {
      use(clientDelay.promise);
      return <h1>Page 2</h1>;
    };
    const refetch = vi
      .fn<RefetchInner>()
      .mockResolvedValueOnce({
        [ROUTE_ID]: ['/two', ''],
        [IS_STATIC_ID]: true,
      })
      .mockReturnValueOnce(secondNavigation.promise);
    installRefetch(refetch);
    window.history.replaceState({}, '', '/one');
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);

    const view = await renderRouter(
      { initialRoute: { path: '/one', query: '', hash: '' } },
      {
        [unstable_getRouteSlotId('/one')]: (
          <>
            <h1>Page 1</h1>
            <Probe />
          </>
        ),
        [unstable_getRouteSlotId('/two')]: <ClientSuspends />,
        [ROUTE_ID]: ['/one', ''],
        [IS_STATIC_ID]: false,
      },
    );

    try {
      if (!capture.router) {
        throw new Error('router not initialized');
      }
      await act(async () => {
        await capture.router!.push('/two');
        await flush();
      });
      expect(view.container.textContent).toContain('Page 1');

      let secondPush!: Promise<void>;
      await act(async () => {
        secondPush = capture.router!.push('/two');
        await Promise.resolve();
      });
      expect(refetch).toHaveBeenCalledTimes(2);

      await act(async () => {
        clientDelay.resolve();
        await flush();
      });
      expect(view.container.textContent).toContain('Page 1');
      expect(window.location.pathname).toBe('/one');

      await act(async () => {
        secondNavigation.resolve({
          [ROUTE_ID]: ['/two', ''],
          [IS_STATIC_ID]: true,
        });
        await secondPush;
        await flush();
      });
      expect(view.container.textContent).toContain('Page 2');
      expect(window.location.pathname).toBe('/two');
    } finally {
      view.unmount();
    }
  });

  test('a delayed failure cannot replace a newer navigation', async () => {
    // The failure lands after a newer navigation already committed, so its
    // controller is aborted and the error must not reach the boundary.
    const broken = createDeferred<Record<string, unknown>>();
    const refetch = vi
      .fn<RefetchInner>()
      .mockReturnValueOnce(broken.promise)
      .mockResolvedValueOnce({
        [ROUTE_ID]: ['/other', ''],
        [IS_STATIC_ID]: false,
      });
    installRefetch(refetch);
    const capture = { router: null as RouterApi | null };
    const Probe = makeProbe(capture);
    testHoisted.elements = {
      root: (
        <>
          <Probe />
          <ErrorBoundary>
            <Children />
          </ErrorBoundary>
        </>
      ),
      [unstable_getRouteSlotId('/start')]: <Link to="/broken">broken</Link>,
      [unstable_getRouteSlotId('/other')]: <div>other page</div>,
      [ROUTE_ID]: ['/start', ''],
      [IS_STATIC_ID]: false,
    };
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = await renderApp(<Router initialRoute={{ path: '/start', query: '', hash: '' }} />);
    try {
      await act(async () => {
        view.container.querySelector('a')?.click();
        await flush();
      });
      expect(refetch).toHaveBeenCalledTimes(1);

      await act(async () => {
        await capture.router!.push('/other');
        await flush();
      });
      await act(async () => {
        broken.reject(new Error('offline'));
        await flush();
      });

      expect(view.container.textContent).toContain('other page');
      expect(view.container.textContent).not.toContain('Caught an unexpected error');
    } finally {
      consoleErrorSpy.mockRestore();
      view.unmount();
    }
  });
});

describe('INTERNAL_ServerRouter', () => {
  test('provides route and blocks client navigation APIs', async () => {
    const capture = { router: null as RouterApi | null };
    const setRouter = (router: RouterApi) => {
      capture.router = router;
    };
    const Probe = () => {
      const router = useRouter() as unknown as RouterApi;
      setRouter(router);
      return <div>{router.path}</div>;
    };

    const elementsPromise = resolvedThenable({
      root: <Children />,
      [unstable_getRouteSlotId('/server')]: <Probe />,
    });

    const view = await renderApp(
      <INTERNAL_ServerRoot elementsPromise={elementsPromise}>
        <INTERNAL_ServerRouter route={{ path: '/server', query: '', hash: '' }} />
      </INTERNAL_ServerRoot>,
    );

    expect(view.container.textContent).toContain('/server');
    expect(capture.router?.path).toBe('/server');
    await expect(capture.router!.push('/next')).rejects.toThrow('changeRoute is not in the server');
    expect(() => capture.router!.prefetch('/next')).not.toThrow();

    view.unmount();
  });
});
