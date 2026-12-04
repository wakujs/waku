/** @vitest-environment happy-dom */

import { act } from 'react';
import type { ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest';
import * as minimalClientRuntime from '../src/minimal/client-runtime.js';
import { INTERNAL_ServerRoot } from '../src/minimal/client-runtime.js';
import type { FetchRsc } from '../src/minimal/client-utils/root-store.js';
import * as minimalClient from '../src/minimal/client.js';
import { getRouterCacheForTest } from '../src/router/client-core-utils/caches.js';
import type { RouterCache } from '../src/router/client-core-utils/caches.js';
import { useHmrRefetch } from '../src/router/client-core-utils/hmr.js';
import {
  useInitialRoute,
  useInitialRscParams,
} from '../src/router/client-core-utils/initial-route.js';
import {
  ROUTE_ID,
  encodeRoutePath,
} from '../src/router/isomorphic-utils/router-protocol.js';

const resolvedThenable = <T,>(value: T): Promise<T> =>
  Object.assign(Promise.resolve(value), {
    status: 'fulfilled' as const,
    value,
  });

const renderApp = async (element: ReactElement) => {
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  return {
    unmount: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
};

beforeAll(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(() => {
  delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
});

describe('useInitialRoute', () => {
  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  test('uses element meta when the ROUTE_ID path differs from the proposed route', async () => {
    window.history.replaceState({}, '', '/start#kept');
    const capture: { route?: unknown; firstHash?: string } = {};
    const Probe = () => {
      const route = useInitialRoute({
        path: '/start',
        query: 'a=1',
        hash: '#kept',
      });
      capture.firstHash ??= route.hash;
      capture.route = route;
      return null;
    };

    const view = await renderApp(
      <INTERNAL_ServerRoot
        elementsPromise={resolvedThenable({
          [ROUTE_ID]: ['/about', 'q=2'],
        })}
      >
        <Probe />
      </INTERNAL_ServerRoot>,
    );

    expect(capture.firstHash).toBe('');
    expect(capture.route).toEqual({
      path: '/about',
      query: 'q=2',
      hash: '#kept',
    });
    view.unmount();
  });

  test('uses the proposed route when ROUTE_ID is absent', async () => {
    window.history.replaceState({}, '', '/start');
    const proposed = { path: '/start', query: 'a=1', hash: '#h' };
    const capture: { route?: unknown; firstHash?: string } = {};
    const Probe = () => {
      const route = useInitialRoute(proposed);
      capture.firstHash ??= route.hash;
      capture.route = route;
      return null;
    };

    const view = await renderApp(
      <INTERNAL_ServerRoot elementsPromise={resolvedThenable({})}>
        <Probe />
      </INTERNAL_ServerRoot>,
    );

    expect(capture.firstHash).toBe('');
    expect(capture.route).toEqual({
      path: '/start',
      query: 'a=1',
      hash: '#h',
    });
    view.unmount();
  });

  test('restores the address-bar hash after mount', async () => {
    window.history.replaceState({}, '', '/start#from-bar');
    const capture: { route?: { hash: string } } = {};
    const Probe = () => {
      capture.route = useInitialRoute({
        path: '/start',
        query: '',
        hash: '#from-fallback',
      });
      return null;
    };

    const view = await renderApp(
      <INTERNAL_ServerRoot elementsPromise={resolvedThenable({})}>
        <Probe />
      </INTERNAL_ServerRoot>,
    );

    expect(capture.route?.hash).toBe('#from-bar');
    view.unmount();
  });
});

describe('useHmrRefetch', () => {
  const stubHot = () => {
    Object.defineProperty(import.meta, 'hot', {
      configurable: true,
      value: {},
    });
  };

  let cache: RouterCache;

  beforeEach(() => {
    // a fresh fetch stands for a freshly mounted Root, and so a fresh cache
    const fetchRsc = vi.fn<FetchRsc>();
    vi.spyOn(minimalClient, 'useFetchRsc_UNSTABLE').mockReturnValue(fetchRsc);
    cache = getRouterCacheForTest(fetchRsc);
    stubHot();
  });

  afterEach(() => {
    Reflect.deleteProperty(import.meta, 'hot');
    vi.restoreAllMocks();
    (
      globalThis as { __WAKU_RSC_RELOAD_LISTENERS__?: (() => void)[] }
    ).__WAKU_RSC_RELOAD_LISTENERS__ = [];
  });

  test('cache clearing preserves lazy-slice registrations', () => {
    cache.slices.registerLazySlice('slice-a');
    cache.clearCaches();
    const ids: string[] = [];
    cache.slices.forEachRegisteredLazySlice((id) => ids.push(id));
    expect(ids).toEqual(['slice-a']);
  });

  test('a lazy slice whose id cannot be requested is not registered', () => {
    expect(() => cache.slices.registerLazySlice('a/../x')).toThrow();
    const ids: string[] = [];
    cache.slices.forEachRegisteredLazySlice((id) => ids.push(id));
    expect(ids).not.toContain('a/../x');
  });

  test('clears caches then refetches the settled route and lazy slices', async () => {
    const order: string[] = [];
    const onBeforeRefetch = vi.fn(() => {
      order.push('before');
    });
    vi.spyOn(cache, 'clearCaches').mockImplementation(() => {
      order.push('clear');
    });
    const refetch = vi.spyOn(cache, 'fetchRsc').mockImplementation(async () => {
      order.push('refetch');
      return {};
    });
    const fetchSlice = vi
      .spyOn(cache.slices, 'fetchSlice')
      .mockImplementation(() => {
        order.push('slice');
      });
    cache.slices.registerLazySlice('slice-a');
    cache.slices.registerLazySlice('slice-b');

    let reload: (() => void) | undefined;
    const register = vi
      .spyOn(minimalClientRuntime, 'useRegisterRscReloadListener')
      .mockImplementation(() => (listener) => {
        reload = listener;
        return () => {};
      });
    const Probe = () => {
      useHmrRefetch({
        getSettledRoute: () => ({ path: '/hot', query: 'q=1', hash: '' }),
        onBeforeRefetch,
      });
      return null;
    };

    const view = await renderApp(
      <INTERNAL_ServerRoot elementsPromise={resolvedThenable({})}>
        <Probe />
      </INTERNAL_ServerRoot>,
    );

    expect(register).toHaveBeenCalled();
    expect(reload).toBeTypeOf('function');
    await act(async () => {
      reload!();
    });

    expect(order.slice(0, 2)).toEqual(['before', 'clear']);
    expect(order).toContain('refetch');
    expect(order).toContain('slice');
    expect(order.indexOf('clear')).toBeLessThan(order.indexOf('refetch'));
    const refetchCall = refetch.mock.calls.find(
      ([rscPath]) => rscPath === encodeRoutePath('/hot'),
    );
    expect(refetchCall).toBeDefined();
    expect(refetchCall?.[1]).toBeInstanceOf(URLSearchParams);
    expect((refetchCall?.[1] as URLSearchParams).get('query')).toBe('q=1');
    expect(fetchSlice).toHaveBeenCalledWith(
      'slice-a',
      expect.any(Function),
      true,
    );
    expect(fetchSlice).toHaveBeenCalledWith(
      'slice-b',
      expect.any(Function),
      true,
    );

    view.unmount();
  });

  test('does not register under INTERNAL_ServerRoot, which has no Root store', async () => {
    const Probe = () => {
      useHmrRefetch({
        getSettledRoute: () => ({ path: '/hot', query: '', hash: '' }),
      });
      return null;
    };

    (
      globalThis as { __WAKU_RSC_RELOAD_LISTENERS__?: (() => void)[] }
    ).__WAKU_RSC_RELOAD_LISTENERS__ = [];

    const view = await renderApp(
      <INTERNAL_ServerRoot elementsPromise={resolvedThenable({})}>
        <Probe />
      </INTERNAL_ServerRoot>,
    );

    expect(
      (globalThis as { __WAKU_RSC_RELOAD_LISTENERS__?: (() => void)[] })
        .__WAKU_RSC_RELOAD_LISTENERS__,
    ).toEqual([]);
    view.unmount();
  });
});

describe('useInitialRscParams', () => {
  test('reuses params for the same key until the creating mount commits', async () => {
    const captured: URLSearchParams[] = [];
    const Probe = ({ path, query }: { path: string; query: string }) => {
      captured.push(useInitialRscParams(path, query));
      return null;
    };

    const view = await renderApp(
      <>
        <Probe path="/a" query="q=1" />
        <Probe path="/a" query="q=1" />
        <Probe path="/b" query="q=1" />
      </>,
    );

    expect(captured).toHaveLength(3);
    expect(captured[0]).toBe(captured[1]);
    expect(captured[2]).not.toBe(captured[0]);
    expect(captured[0]!.get('query')).toBe('q=1');
    const first = captured[0];
    view.unmount();

    captured.length = 0;
    const next = await renderApp(<Probe path="/a" query="q=1" />);
    expect(captured[0]).not.toBe(first);
    next.unmount();
  });
});
