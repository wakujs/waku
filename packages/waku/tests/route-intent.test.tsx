// @vitest-environment happy-dom

import { Component, Suspense, act, startTransition, use, useLayoutEffect } from 'react';
import type { ReactNode } from 'react';
import { createRequire } from 'node:module';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ETAGS_ID } from '../src/lib/utils-isomorphic/etags.js';
import { callServerRsc } from '../src/minimal/client-runtime.js';
import { clearInitialRscEntries } from '../src/minimal/client-utils/initial-rsc-store.js';
import {
  Children_UNSTABLE as Children,
  Slot_UNSTABLE as Slot,
  useElementsPromise_UNSTABLE as useElementsPromise,
  useFetchRsc_UNSTABLE as useFetchRsc,
  useMergeElements_UNSTABLE as useMergeElements,
} from '../src/minimal/client.js';
import { unstable_cancelRender as cancelRender } from '../src/minimal/server.js';
import { useRouterCache_UNSTABLE as useRouterCache } from '../src/router/client-core.js';
import { ErrorBoundary, Router, useRouter } from '../src/router/client.js';
import {
  ACTION_LOCATION_HEADER,
  HAS404_ID,
  INTENT_ID,
  IS_ORIGIN_ID,
  IS_STATIC_ID,
  ROUTE_ID,
  encodeSliceId,
  getRouteSlotId,
} from '../src/router/isomorphic-utils/router-protocol.js';
import type { RouteIntentData } from '../src/router/isomorphic-utils/router-protocol.js';
import {
  requestNotFound,
  requestRedirect,
  requestRefresh,
  unstable_defineRouter,
} from '../src/router/server.js';

type Elements = Readonly<Record<string | symbol, unknown>>;
const { createFromReadableStream } = createRequire(import.meta.url)(
  'react-server-dom-webpack/client.edge',
) as {
  createFromReadableStream: (stream: ReadableStream, options: unknown) => Promise<Elements>;
};
const mocks = vi.hoisted(() => ({
  queue: [] as Array<Elements | Promise<Elements>>,
}));

vi.mock('react-server-dom-webpack/client', () => ({
  default: {
    createFromFetch: (response: Promise<Response>) => {
      const elements = mocks.queue.shift();
      if (!elements) {
        throw new Error('Unexpected RSC request');
      }
      return response.then(() => elements);
    },
    encodeReply: async () => '',
    createTemporaryReferenceSet: () => new Map(),
  },
}));

vi.mock('../src/server.js', () => ({
  serializeRsc: vi.fn(),
  deserializeRsc: vi.fn(),
}));

const defer = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};
const deferIntent = () => {
  const deferred = defer<string | undefined>();
  return {
    promise: deferred.promise,
    resolve: (value: RouteIntentData | null) =>
      deferred.resolve(value === null ? undefined : JSON.stringify(value)),
  };
};
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
let root: ReturnType<typeof createRoot> | undefined;
let controls: {
  router: ReturnType<typeof useRouter>;
  fetch: ReturnType<typeof useRouterCache>['fetchRsc'];
  rawFetch: ReturnType<typeof useFetchRsc>;
  merge: ReturnType<typeof useMergeElements>;
  elements: Elements;
};

const Probe = () => {
  const router = useRouter();
  const { fetchRsc: fetch } = useRouterCache();
  const rawFetch = useFetchRsc();
  const merge = useMergeElements();
  const elements = use(useElementsPromise());
  useLayoutEffect(() => {
    controls = { router, fetch, rawFetch, merge, elements };
  });
  return <output>{router.path}</output>;
};

const payload = (
  path: string,
  intent: Promise<string | undefined> = Promise.resolve(undefined),
  isStatic = false,
): Elements => ({
  root: (
    <>
      <Probe />
      <Children />
    </>
  ),
  [ROUTE_ID]: [path, ''],
  [IS_STATIC_ID]: isStatic,
  [INTENT_ID]: intent,
  [getRouteSlotId(path)]: <p>Page {path}</p>,
  ...(isStatic ? { [ETAGS_ID]: { root: 1, [getRouteSlotId(path)]: 1 } } : {}),
});

const mount = async (path = '/one') => {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container, { onCaughtError: () => {} });
  await act(async () => {
    root!.render(
      <Suspense fallback={null}>
        <Router initialRoute={{ path, query: '', hash: '' }} />
      </Suspense>,
    );
    await flush();
  });
  return container;
};

beforeEach(() => {
  vi.stubEnv('WAKU_CONFIG_BASE_PATH', '/');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}')),
  );
  window.history.replaceState({}, '', '/one');
  clearInitialRscEntries();
  mocks.queue = [];
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  clearInitialRscEntries();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test('a settled empty intent does not construct a navigation URL', async () => {
  const pending = deferIntent();
  mocks.queue.push(payload('/one', pending.promise));
  const view = await mount();
  const URLConstructor = globalThis.URL;
  const construct = vi.fn();
  vi.stubGlobal(
    'URL',
    new Proxy(URLConstructor, {
      construct(target, args, newTarget) {
        construct();
        return Reflect.construct(target, args, newTarget);
      },
    }),
  );
  await act(async () => {
    pending.resolve(null);
    await flush();
  });
  expect(construct).not.toHaveBeenCalled();
  expect(window.location.pathname).toBe('/one');
  expect(view.textContent).toContain('Page /one');
});

test('a navigation commits while its intent stays pending', async () => {
  mocks.queue.push(payload('/one'));
  const view = await mount();
  const pending = deferIntent();
  mocks.queue.push(payload('/two', pending.promise));
  await act(async () => {
    await controls.router.push('/two');
    await flush();
  });
  expect(window.location.pathname).toBe('/two');
  expect(view.textContent).toContain('Page /two');
  expect(controls.elements[INTENT_ID]).toBe(pending.promise);
});

test.each([false, true])(
  'a follow reloads at most once per build on a build mismatch (ready: %s)',
  async (ready) => {
    vi.stubEnv('WAKU_BUILD_ID', 'current');
    sessionStorage.setItem('waku:build-id-mismatch-reload:current', '');
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    const caught = vi
      .spyOn(ErrorBoundary.prototype, 'componentDidCatch')
      .mockImplementation(() => {});
    const appRoot = (
      <>
        <Probe />
        <ErrorBoundary>
          <Children />
        </ErrorBoundary>
      </>
    );
    try {
      const intent = deferIntent();
      mocks.queue.push({
        ...payload('/one', intent.promise),
        root: appRoot,
        _buildId: 'current',
      });
      await mount();
      if (ready) {
        mocks.queue.push({
          ...payload('/gate', Promise.resolve(JSON.stringify({ status: 307, location: '/two' }))),
          root: appRoot,
          _buildId: 'current',
        });
      }
      mocks.queue.push({
        ...payload('/two'),
        root: appRoot,
        _buildId: 'previous',
      });
      await act(async () => {
        if (ready) {
          await expect(controls.router.push('/gate')).rejects.toThrow(
            'RSC response is from a different build',
          );
        } else {
          intent.resolve({ status: 307, location: '/two' });
        }
        await flush();
      });
      expect(reload).not.toHaveBeenCalled();
      expect(caught).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'RSC response is from a different build',
        }),
        expect.anything(),
      );
    } finally {
      sessionStorage.clear();
    }
  },
);

test('a ready redirect retains content until its destination loads', async () => {
  mocks.queue.push(payload('/one'));
  const view = await mount();
  const destination = defer<Elements>();
  mocks.queue.push(
    {
      ...payload('/gate', Promise.resolve(JSON.stringify({ status: 307, location: '/done' }))),
      [getRouteSlotId('/gate')]: <p>Intermediate gate screen</p>,
    },
    destination.promise,
  );
  const requests = vi.mocked(fetch).mock.calls.length;
  let navigating!: Promise<void>;
  await act(async () => {
    navigating = controls.router.push('/gate');
    await flush();
  });
  expect(vi.mocked(fetch).mock.calls).toHaveLength(requests + 2);
  expect(view.textContent).toContain('Page /one');
  expect(view.textContent).not.toContain('Intermediate gate screen');
  expect(window.location.pathname).toBe('/one');
  await act(async () => {
    destination.resolve(payload('/done'));
    await navigating;
    await flush();
  });
  expect(view.textContent).toContain('Page /done');
  expect(window.location.pathname).toBe('/done');
});

test.each([false, true])(
  'a prefetched ready redirect retains content until its destination loads (instant: %s)',
  async (instant) => {
    mocks.queue.push(payload('/one'));
    const view = await mount();
    mocks.queue.push(
      payload('/gate', Promise.resolve(JSON.stringify({ status: 307, location: '/done' }))),
    );
    await act(async () => {
      controls.router.prefetch('/gate');
      await flush();
    });
    const destination = defer<Elements>();
    const requests = vi.mocked(fetch).mock.calls.length;
    mocks.queue.push(destination.promise);
    let navigating!: Promise<void>;
    await act(async () => {
      navigating = controls.router.push('/gate', {
        unstable_instant: instant,
      });
      await flush();
    });
    expect(vi.mocked(fetch).mock.calls).toHaveLength(requests + 1);
    expect(view.textContent).toContain('Page /one');
    expect(view.textContent).not.toContain('Page /gate');
    expect(window.location.pathname).toBe('/one');
    await act(async () => {
      destination.resolve(payload('/done'));
      await navigating;
      await flush();
    });
    expect(view.textContent).toContain('Page /done');
    expect(window.location.pathname).toBe('/done');
  },
);

test.each(['redirect', 'notFound', 'notFoundWithoutPage'] as const)(
  'a cancelled resolver follows %s from a pending navigation',
  async (kind) => {
    mocks.queue.push(payload('/one'));
    const view = await mount();
    const router = unstable_defineRouter({
      resolve: async () => {
        if (kind === 'redirect') {
          requestRedirect('/done');
        } else {
          requestNotFound();
        }
        return cancelRender();
      },
      getHas404: async () => kind === 'notFound',
    });
    let elements!: Elements;
    await router.handleRequest(
      {
        type: 'rsc',
        pathname: '/RSC/R/gate',
        rscPath: 'R/gate',
        rscParams: new URLSearchParams({ query: 'q=one' }),
        req: new Request('http://localhost/RSC/R/gate'),
      },
      {
        renderRsc: async (data) => {
          elements = data;
          return new ReadableStream({
            start(controller) {
              controller.close();
            },
          });
        },
        renderHtml: vi.fn(),
        renderHtmlFallback: vi.fn(),
        loadBuildMetadata: vi.fn(),
      },
    );
    const destination = kind === 'redirect' ? '/done' : '/404';
    mocks.queue.push(elements);
    if (kind !== 'notFoundWithoutPage') {
      mocks.queue.push(payload(destination));
    }
    await act(async () => {
      const navigating = controls.router.push('/gate?q=one');
      if (kind === 'notFoundWithoutPage') {
        await expect(navigating).rejects.toThrow('Not Found');
      } else {
        await navigating;
      }
      await flush();
    });
    expect(window.location.pathname + window.location.search).toBe(
      kind === 'redirect' ? '/done' : '/gate?q=one',
    );
    expect(view.textContent).toContain(
      kind === 'notFoundWithoutPage' ? 'Not Found' : 'Page ' + destination,
    );
  },
);

test('a self redirect stops before another request is sent', async () => {
  const intent = deferIntent();
  mocks.queue.push(payload('/one', intent.promise));
  await mount();
  const requests = vi.mocked(fetch).mock.calls.length;
  await expect(
    act(async () => {
      intent.resolve({ status: 307, location: '/one' });
      await flush();
    }),
  ).rejects.toThrow('detected a navigation loop');
  expect(vi.mocked(fetch).mock.calls).toHaveLength(requests);
});

test('notFound without a custom page shows the fallback at the requested URL', async () => {
  const intent = deferIntent();
  mocks.queue.push(payload('/one', intent.promise));
  const view = await mount();
  const requests = vi.mocked(fetch).mock.calls.length;
  await act(async () => {
    intent.resolve({ status: 404 });
    await flush();
  });
  expect(view.textContent).toContain('Not Found');
  expect(view.textContent).not.toContain('Page /one');
  expect(window.location.pathname).toBe('/one');
  expect(vi.mocked(fetch).mock.calls).toHaveLength(requests);
});

test('a not-found intent uses the outer fallback when no root is available', async () => {
  const pending = deferIntent();
  mocks.queue.push({ ...payload('/one', pending.promise), root: null });
  const view = await mount();
  await act(async () => {
    pending.resolve({ status: 404 });
    await flush();
  });
  expect(view.querySelector('h1')?.textContent).toBe('Not Found');
  expect(window.location.pathname).toBe('/one');
});

test('browser navigation recovers from not-found without a root error boundary', async () => {
  mocks.queue.push(payload('/one'));
  const view = await mount();
  const intent = deferIntent();
  mocks.queue.push(payload('/two', intent.promise));
  await act(async () => {
    await controls.router.push('/two');
    await flush();
    intent.resolve({ status: 404 });
    await flush();
  });
  expect(view.textContent).toContain('Not Found');

  mocks.queue.push(payload('/one'));
  await act(async () => {
    window.history.replaceState({}, '', '/one');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await flush();
  });
  expect(view.textContent).toContain('Page /one');
});

test.each([false, true])(
  'a redirect to a missing route follows the custom 404 once (instant: %s)',
  async (instant) => {
    mocks.queue.push({ ...payload('/one'), [HAS404_ID]: true });
    const view = await mount();
    const intent = deferIntent();
    mocks.queue.push(payload('/gate', intent.promise));
    await act(async () => {
      await controls.router.push('/gate', { unstable_instant: instant });
      await flush();
    });
    const requests = vi.mocked(fetch).mock.calls.length;
    mocks.queue.push(payload('/missing'), payload('/404'));
    vi.mocked(fetch).mockResolvedValueOnce(new Response('missing', { status: 404 }));
    await act(async () => {
      intent.resolve({ status: 307, location: '/missing?q=one' });
      await flush();
    });
    expect(view.textContent).toContain('Page /404');
    expect(window.location.pathname + window.location.search).toBe('/missing?q=one');
    expect(vi.mocked(fetch).mock.calls).toHaveLength(requests + 2);
  },
);

test('a custom 404 that requests not-found does not fetch itself again', async () => {
  mocks.queue.push({ ...payload('/one'), [HAS404_ID]: true });
  const view = await mount();
  const missing = deferIntent();
  mocks.queue.push({ ...payload('/404', missing.promise), [HAS404_ID]: true });
  await act(async () => {
    await controls.router.push('/404');
    await flush();
  });
  const requests = vi.mocked(fetch).mock.calls.length;
  await act(async () => {
    missing.resolve({ status: 404 });
    await flush();
  });
  expect(view.textContent).toContain('Page /404');
  expect(vi.mocked(fetch).mock.calls).toHaveLength(requests);
});

test.each(['slice', 'action'] as const)(
  'a normal %s response preserves the active page intent',
  async (kind) => {
    const pending = deferIntent();
    mocks.queue.push(payload('/one', pending.promise));
    const view = await mount();
    mocks.queue.push({
      [INTENT_ID]: Promise.resolve(undefined),
      sidebar: 'updated',
      _value: 'saved',
    });
    await act(async () => {
      if (kind === 'action') {
        expect(await callServerRsc('actions#save', [])).toBe('saved');
      } else {
        await controls.merge(await controls.fetch(encodeSliceId('sidebar')));
      }
      await flush();
    });
    expect(controls.elements[INTENT_ID]).toBe(pending.promise);
    mocks.queue.push(payload('/done'));
    await act(async () => {
      pending.resolve({ status: 307, location: '/done' });
      await flush();
    });
    expect(window.location.pathname).toBe('/done');
    expect(view.textContent).toContain('Page /done');
  },
);

test.each([
  { ready: true, intent: { status: 307, location: '/login' } },
  { ready: false, intent: { status: 307, location: '/login' } },
  { ready: true, intent: { status: 404 } },
  { ready: false, intent: { status: 404 } },
] as const)(
  'a server-function rerender owns its $intent intent (ready: $ready)',
  async ({ ready, intent }) => {
    mocks.queue.push(payload('/one'));
    const view = await mount();
    const pending = deferIntent();
    if (ready) {
      pending.resolve(intent);
    }
    mocks.queue.push({
      ...payload('/posts/1', pending.promise),
      _value: 'saved',
    });
    if (intent.status === 307) {
      mocks.queue.push(payload('/login'));
    }
    await act(async () => {
      expect(await callServerRsc('actions#save', [])).toBe('saved');
      await flush();
      if (!ready) {
        pending.resolve(intent);
        await flush();
      }
    });
    if (intent.status === 307) {
      expect(window.location.pathname).toBe('/login');
      expect(view.textContent).toContain('Page /login');
    } else {
      expect(view.textContent).toContain('Not Found');
      expect(view.textContent).not.toContain('Page /posts/1');
    }
  },
);

test('a partial intent is observed while the page intent remains pending', async () => {
  const page = deferIntent();
  const partial = deferIntent();
  mocks.queue.push(payload('/one', page.promise));
  const view = await mount();
  mocks.queue.push({ [INTENT_ID]: partial.promise, sidebar: 'loaded' });
  await act(async () => {
    await controls.merge(await controls.fetch(encodeSliceId('sidebar')));
    await flush();
  });
  expect(controls.elements[INTENT_ID]).toBe(page.promise);
  mocks.queue.push(payload('/done'));
  await act(async () => {
    partial.resolve({ status: 307, location: '/done' });
    await flush();
  });
  expect(window.location.pathname).toBe('/done');
  expect(view.textContent).toContain('Page /done');
  page.resolve(null);
});

test('a pending partial intent is ignored after its Router unmounts', async () => {
  mocks.queue.push(payload('/one'));
  const view = await mount();
  const pending = deferIntent();
  mocks.queue.push({ [INTENT_ID]: pending.promise, sidebar: 'loaded' });
  await act(async () => {
    await controls.fetch(encodeSliceId('sidebar'));
    await flush();
    root!.render(null);
  });
  const requests = vi.mocked(fetch).mock.calls.length;
  await act(async () => {
    pending.resolve({ status: 307, location: '/stale' });
    await flush();
  });
  expect(view.textContent).toBe('');
  expect(window.location.pathname).toBe('/one');
  expect(vi.mocked(fetch).mock.calls).toHaveLength(requests);
});

test('page, slice and action responses share observation of the same intent promise', async () => {
  const pending = deferIntent();
  const then = vi.spyOn(pending.promise, 'then');
  mocks.queue.push(payload('/one', pending.promise));
  const view = await mount();
  mocks.queue.push(
    { [INTENT_ID]: pending.promise, sidebar: 'updated' },
    { [INTENT_ID]: pending.promise, _value: 'saved' },
  );
  await act(async () => {
    await controls.merge(await controls.fetch(encodeSliceId('sidebar')));
    expect(await callServerRsc('actions#save', [])).toBe('saved');
    await flush();
  });
  expect(then).toHaveBeenCalledOnce();
  const requests = vi.mocked(fetch).mock.calls.length;
  mocks.queue.push(payload('/done'));
  await act(async () => {
    pending.resolve({ status: 307, location: '/done' });
    await flush();
  });
  expect(view.textContent).toContain('Page /done');
  expect(window.location.pathname).toBe('/done');
  expect(vi.mocked(fetch).mock.calls).toHaveLength(requests + 1);
});

test('a Router cache fetch in an initial descendant layout effect observes its intent without a merge', async () => {
  const FetchOnMount = () => {
    const { fetchRsc } = useRouterCache();
    useLayoutEffect(() => {
      void fetchRsc(encodeSliceId('sidebar'));
    }, [fetchRsc]);
    return <p>Page /one</p>;
  };
  mocks.queue.push(
    { ...payload('/one'), [getRouteSlotId('/one')]: <FetchOnMount /> },
    {
      [INTENT_ID]: Promise.resolve(JSON.stringify({ status: 307, location: '/done' })),
      sidebar: 'loaded',
    },
    payload('/done'),
  );
  const view = await mount();
  await act(async () => {
    await flush();
  });
  expect(view.textContent).toContain('Page /done');
  expect(window.location.pathname).toBe('/done');
});

test('a raw Minimal fetch returns intent data without applying Router navigation', async () => {
  mocks.queue.push(payload('/one'));
  const view = await mount();
  const value = JSON.stringify({ status: 307, location: '/done' });
  mocks.queue.push({ [INTENT_ID]: Promise.resolve(value) });
  await act(async () => {
    const result = await controls.rawFetch(encodeSliceId('sidebar'));
    await expect(result[INTENT_ID]).resolves.toBe(value);
    await flush();
  });
  expect(view.textContent).toContain('Page /one');
  expect(window.location.pathname).toBe('/one');
  expect(vi.mocked(fetch).mock.calls).toHaveLength(2);
});

test('a late page intent cannot leave a reused static route', async () => {
  window.history.replaceState({}, '', '/two');
  mocks.queue.push(payload('/two', Promise.resolve(undefined), true));
  const view = await mount('/two');
  const pending = deferIntent();
  mocks.queue.push(payload('/one', pending.promise));
  await act(async () => {
    await controls.router.push('/one');
    await flush();
  });
  await act(async () => {
    await controls.router.push('/two');
    await flush();
  });
  const requests = vi.mocked(fetch).mock.calls.length;
  await act(async () => {
    pending.resolve({ status: 307, location: '/wrong' });
    await flush();
  });
  expect(window.location.pathname).toBe('/two');
  expect(view.textContent).toContain('Page /two');
  expect(vi.mocked(fetch).mock.calls).toHaveLength(requests);
});

test('a static response clears the previous dynamic route intent', async () => {
  const pending = deferIntent();
  mocks.queue.push(payload('/one', pending.promise));
  const view = await mount();
  const metadata = await createFromReadableStream(
    new Response('0:{"ROUTE":["/two",""],"IS_STATIC":true,"INTENT":null}\n').body!,
    {
      serverConsumerManifest: {
        moduleMap: {},
        serverModuleMap: {},
        moduleLoading: null,
      },
    },
  );
  mocks.queue.push({
    ...metadata,
    [getRouteSlotId('/two')]: <p>Page /two</p>,
  });
  await act(async () => {
    await controls.router.push('/two');
    await flush();
  });
  expect(controls.elements[INTENT_ID]).toBeNull();
  const requests = vi.mocked(fetch).mock.calls.length;
  await act(async () => {
    pending.resolve({ status: 307, location: '/wrong' });
    await flush();
  });
  expect(window.location.pathname).toBe('/two');
  expect(view.textContent).toContain('Page /two');
  expect(vi.mocked(fetch).mock.calls).toHaveLength(requests);
});

test('a partial intent is ignored after its originating route was left', async () => {
  const pending = deferIntent();
  mocks.queue.push(payload('/one'));
  const view = await mount();
  mocks.queue.push({ [INTENT_ID]: pending.promise, sidebar: 'loaded' });
  await act(async () => {
    await controls.merge(await controls.fetch(encodeSliceId('sidebar')));
    await flush();
  });
  mocks.queue.push(payload('/two'));
  await act(async () => {
    await controls.router.push('/two');
    await flush();
  });
  const requests = vi.mocked(fetch).mock.calls.length;
  await act(async () => {
    pending.resolve({ status: 307, location: '/wrong' });
    await flush();
  });
  expect(window.location.pathname).toBe('/two');
  expect(view.textContent).toContain('Page /two');
  expect(vi.mocked(fetch).mock.calls).toHaveLength(requests);
});

test('an old intent cannot supersede a newer pending navigation', async () => {
  const pending = deferIntent();
  const destination = defer<Elements>();
  mocks.queue.push(payload('/one', pending.promise));
  const view = await mount();
  mocks.queue.push(destination.promise);
  let pushed!: Promise<void>;
  await act(async () => {
    pushed = controls.router.push('/two');
    await flush();
  });
  const requests = vi.mocked(fetch).mock.calls.length;
  await act(async () => {
    pending.resolve({ status: 307, location: '/wrong' });
    await flush();
  });
  expect(view.textContent).toContain('Page /one');
  expect(vi.mocked(fetch).mock.calls).toHaveLength(requests);
  await act(async () => {
    destination.resolve(payload('/two'));
    await pushed;
    await flush();
  });
  expect(window.location.pathname).toBe('/two');
  expect(view.textContent).toContain('Page /two');
});

test.each(['page', 'slice', 'action'] as const)(
  'a rejected %s intent cannot interrupt a newer pending navigation',
  async (source) => {
    const pending = defer<string | undefined>();
    const destination = defer<Elements>();
    mocks.queue.push(payload('/one', source === 'page' ? pending.promise : undefined));
    const view = await mount();
    if (source !== 'page') {
      mocks.queue.push({ [INTENT_ID]: pending.promise });
      await act(async () => {
        if (source === 'action') {
          await callServerRsc('actions#save', []);
        } else {
          await controls.merge(await controls.fetch(encodeSliceId('sidebar')));
        }
        await flush();
      });
    }
    mocks.queue.push(destination.promise);
    let pushed!: Promise<void>;
    await act(async () => {
      pushed = controls.router.push('/two');
      await flush();
    });
    await act(async () => {
      pending.reject(new Error('old response disconnected'));
      await flush();
    });
    expect(view.textContent).toContain('Page /one');
    await act(async () => {
      destination.resolve(payload('/two'));
      await pushed;
      await flush();
    });
    expect(view.textContent).toContain('Page /two');
    expect(window.location.pathname).toBe('/two');
  },
);

test('an action redirect yields to a navigation that is already in flight', async () => {
  mocks.queue.push(payload('/one'));
  const view = await mount();
  const intent = deferIntent();
  mocks.queue.push({ [INTENT_ID]: intent.promise });
  await act(async () => {
    await callServerRsc('actions#save', []);
    await flush();
  });
  const destination = defer<Elements>();
  mocks.queue.push(destination.promise);
  let pushed!: Promise<void>;
  await act(async () => {
    pushed = controls.router.push('/two');
    await flush();
  });
  const requests = vi.mocked(fetch).mock.calls.length;
  await act(async () => {
    intent.resolve({ status: 307, location: '/stale' });
    await flush();
  });
  expect(vi.mocked(fetch).mock.calls).toHaveLength(requests);
  await act(async () => {
    destination.resolve(payload('/two'));
    await pushed;
    await flush();
  });
  expect(view.textContent).toContain('Page /two');
  expect(window.location.pathname).toBe('/two');
});

test('a dynamic redirect is fetched again while its static destination is reused', async () => {
  mocks.queue.push(payload('/one'));
  const view = await mount();
  const intent: RouteIntentData = { status: 307, location: '/done' };
  mocks.queue.push(
    payload('/gate', Promise.resolve(JSON.stringify(intent))),
    payload('/done', Promise.resolve(undefined), true),
  );
  await act(async () => {
    await controls.router.push('/gate');
    await flush();
  });
  expect(window.location.pathname).toBe('/done');
  expect(controls.elements).not.toHaveProperty(getRouteSlotId('/gate'));
  const requests = vi.mocked(fetch).mock.calls.length;
  mocks.queue.push(payload('/gate', Promise.resolve(JSON.stringify(intent))));
  await act(async () => {
    await controls.router.push('/gate');
    await flush();
  });
  expect(window.location.pathname).toBe('/done');
  expect(view.textContent).toContain('Page /done');
  expect(controls.elements).not.toHaveProperty(getRouteSlotId('/gate'));
  expect(vi.mocked(fetch).mock.calls).toHaveLength(requests + 1);
});

test.each([false, true])('rejects fragment-only server redirects (ready: %s)', async (ready) => {
  mocks.queue.push(payload('/one'));
  await mount();
  const pending = deferIntent();
  if (ready) {
    pending.resolve({ status: 307, location: '/article#comments' });
  }
  mocks.queue.push(payload('/article', pending.promise));
  if (!ready) {
    await act(async () => {
      await controls.router.push('/article');
      await flush();
    });
  }
  await expect(
    act(async () => {
      if (ready) {
        await controls.router.push('/article');
      } else {
        pending.resolve({ status: 307, location: '/article#comments' });
      }
      await flush();
    }),
  ).rejects.toThrow('detected a navigation loop');
  expect(window.location.hash).toBe('');
  expect(vi.mocked(fetch).mock.calls).toHaveLength(2);
});

test('a hash-only navigation preserves the current server-render intent', async () => {
  const pending = deferIntent();
  mocks.queue.push(payload('/one', pending.promise));
  const view = await mount();
  await act(async () => {
    await controls.router.push('/one#section');
    await flush();
  });
  expect(controls.elements[INTENT_ID]).toBe(pending.promise);
  mocks.queue.push(payload('/done'));
  await act(async () => {
    pending.resolve({ status: 307, location: '/done' });
    await flush();
  });
  expect(window.location.pathname).toBe('/done');
  expect(view.textContent).toContain('Page /done');
});

test('an instant navigation observes its new intent while the previous page intent stays pending', async () => {
  const previous = deferIntent();
  const incoming = deferIntent();
  mocks.queue.push({
    ...payload('/one', previous.promise),
    [getRouteSlotId('/gate')]: <p>Page /gate</p>,
    [ETAGS_ID]: { root: 1, [getRouteSlotId('/gate')]: 1 },
  });
  const view = await mount();
  mocks.queue.push(payload('/gate', incoming.promise), payload('/done'));
  await act(async () => {
    await controls.router.push('/gate', { unstable_instant: true });
    await flush();
  });
  expect(window.location.pathname).toBe('/gate');
  await act(async () => {
    incoming.resolve({ status: 307, location: '/done' });
    await flush();
  });
  expect(window.location.pathname).toBe('/done');
  expect(view.textContent).toContain('Page /done');
});

test('an intent redirect preserves scroll: false through its follow', async () => {
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  mocks.queue.push(payload('/one'));
  const view = await mount();
  const intent = deferIntent();
  mocks.queue.push(payload('/gate', intent.promise), payload('/done'));
  await act(async () => {
    await controls.router.push('/gate', { scroll: false });
    await flush();
    intent.resolve({ status: 307, location: '/done' });
    await flush();
  });
  expect(view.textContent).toContain('Page /done');
  expect(window.location.pathname).toBe('/done');
  expect(scroll).not.toHaveBeenCalled();
});

test.each([false, true])(
  'a late intent redirect replaces one requested history entry (instant: %s)',
  async (instant) => {
    mocks.queue.push({
      ...payload('/one'),
      [getRouteSlotId('/gate')]: <p>Cached gate</p>,
      [ETAGS_ID]: { root: 1, [getRouteSlotId('/gate')]: 1 },
    });
    const view = await mount();
    const push = vi.spyOn(window.history, 'pushState');
    const replace = vi.spyOn(window.history, 'replaceState');
    const intent = deferIntent();
    mocks.queue.push(payload('/gate', intent.promise), payload('/done'));
    await act(async () => {
      await controls.router.push('/gate', { unstable_instant: instant });
      await flush();
    });
    expect(window.location.pathname).toBe('/gate');
    await act(async () => {
      intent.resolve({ status: 307, location: '/done' });
      await flush();
    });
    expect(view.textContent).toContain('Page /done');
    expect(window.location.pathname).toBe('/done');
    expect(push).toHaveBeenCalledOnce();
    expect(replace).toHaveBeenCalledOnce();
  },
);

test('an absolute intent leaves once without fetching its destination', async () => {
  const leave = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
  const intent = deferIntent();
  mocks.queue.push(payload('/one', intent.promise));
  await mount();
  const requests = vi.mocked(fetch).mock.calls.length;
  await act(async () => {
    intent.resolve({
      status: 307,
      location: window.location.origin + '/api/logout',
    });
    await flush();
  });
  expect(leave).toHaveBeenCalledExactlyOnceWith(window.location.origin + '/api/logout');
  expect(vi.mocked(fetch).mock.calls).toHaveLength(requests);
});

test('a navigation to a same-origin URL with credentials leaves them out of the document URL', async () => {
  mocks.queue.push(payload('/one'));
  const view = await mount();
  const destination = new URL('/two', window.location.href);
  destination.username = 'user';
  destination.password = 'pass';
  mocks.queue.push(payload('/two'));
  await act(async () => {
    await controls.router.push(destination.href);
    await flush();
  });
  expect(view.textContent).toContain('Page /two');
  expect(window.location.href).toBe(window.location.origin + '/two');
});

test('an app-relative redirect stays on this origin after a navigation to a pathname starting with //', async () => {
  const leave = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
  mocks.queue.push(payload('/one'));
  const view = await mount();
  const intent = deferIntent();
  mocks.queue.push({ ...payload('/404', intent.promise), [HAS404_ID]: true });
  await act(async () => {
    await controls.router.push('/.//other.example//other.example/x');
    await flush();
  });
  expect(window.location.href).toBe(window.location.origin + '//other.example//other.example/x');
  mocks.queue.push(payload('/login'));
  await act(async () => {
    intent.resolve({ status: 307, location: '/login' });
    await flush();
  });
  expect(leave).not.toHaveBeenCalled();
  expect(view.textContent).toContain('Page /login');
  expect(window.location.href).toBe(window.location.origin + '/login');
});

test('an app-relative redirect stays on this origin after an action refreshes a document whose pathname starts with //', async () => {
  const leave = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
  window.history.replaceState({}, '', '/.//other.example//other.example/x');
  mocks.queue.push({ ...payload('/404'), [HAS404_ID]: true });
  const view = await mount('/404');
  const intent = deferIntent();
  mocks.queue.push({
    ...payload('/404', intent.promise),
    [HAS404_ID]: true,
    [IS_ORIGIN_ID]: true,
  });
  await act(async () => {
    await callServerRsc('actions#refresh', []);
    await flush();
  });
  mocks.queue.push(payload('/login'));
  await act(async () => {
    intent.resolve({ status: 307, location: '/login' });
    await flush();
  });
  expect(leave).not.toHaveBeenCalled();
  expect(view.textContent).toContain('Page /login');
  expect(window.location.href).toBe(window.location.origin + '/login');
});

const requestedPathnames = () =>
  vi
    .mocked(fetch)
    .mock.calls.map(([input]) => new URL(String(input), window.location.href).pathname);

test('a document at a path that is not a route path hydrates the not-found page', async () => {
  window.history.replaceState({}, '', '/exists///');
  mocks.queue.push({ ...payload('/404'), [HAS404_ID]: true });
  const view = await mount('/exists/');
  expect(view.textContent).toContain('Page /404');
  expect(window.location.pathname).toBe('/exists///');
});

test('a navigation to a path that is not a route path requests it as written and shows the not-found page', async () => {
  mocks.queue.push({ ...payload('/one'), [HAS404_ID]: true });
  const view = await mount();
  mocks.queue.push({ ...payload('/404'), [HAS404_ID]: true });
  await act(async () => {
    await controls.router.push('/exists///');
    await flush();
  });
  expect(requestedPathnames().at(-1)).toBe('/RSC/R/exists/_.txt');
  expect(view.textContent).toContain('Page /404');
  expect(window.location.pathname).toBe('/exists///');
});

test('a navigation to a path with an encoded dot segment requests no part of it and shows the not-found page', async () => {
  mocks.queue.push({ ...payload('/one'), [HAS404_ID]: true });
  const view = await mount();
  mocks.queue.push({ ...payload('/404'), [HAS404_ID]: true });
  await act(async () => {
    await controls.router.push('/exists/..%2f..%2fother');
    await flush();
  });
  expect(requestedPathnames().at(-1)).toBe('/RSC/R.txt');
  expect(view.textContent).toContain('Page /404');
  expect(window.location.pathname).toBe('/exists/..%2f..%2fother');
});

test('without a not-found page, a path that is not a route path is requested as written and fails as a missing route', async () => {
  mocks.queue.push(payload('/one'));
  const view = await mount();
  vi.mocked(fetch).mockResolvedValueOnce(new Response('Not Found', { status: 404 }));
  mocks.queue.push({});
  let outcome: unknown;
  await act(async () => {
    outcome = await controls.router.push('/exists///').catch((error) => error);
    await flush();
  });
  expect(requestedPathnames().at(-1)).toBe('/RSC/R/exists/_.txt');
  expect(outcome).toBeInstanceOf(Error);
  expect(view.textContent).not.toContain('Page /404');
});

test('prefetching a path that is not a route path requests it as written', async () => {
  mocks.queue.push({ ...payload('/one'), [HAS404_ID]: true });
  await mount();
  mocks.queue.push({ ...payload('/404'), [HAS404_ID]: true });
  await act(async () => {
    controls.router.prefetch('/exists/index.html/index.html');
    await flush();
  });
  expect(requestedPathnames().at(-1)).toBe('/RSC/R/exists/index.html.txt');
});

test('a redirect to a path that is not a route path shows the not-found page', async () => {
  const intent = deferIntent();
  mocks.queue.push({ ...payload('/one', intent.promise), [HAS404_ID]: true });
  const view = await mount();
  mocks.queue.push({ ...payload('/404'), [HAS404_ID]: true });
  await act(async () => {
    intent.resolve({ status: 307, location: '/exists///' });
    await flush();
  });
  expect(requestedPathnames().at(-1)).toBe('/RSC/R/exists/_.txt');
  expect(view.textContent).toContain('Page /404');
});

test.each(['push', 'replace'] as const)(
  'a ready absolute redirect preserves the %s history intent',
  async (mode) => {
    mocks.queue.push(payload('/one'));
    await mount();
    const initialLength = window.history.length;
    let atLeave: { href: string; length: number } | undefined;
    const leave = vi.spyOn(window.location, 'replace').mockImplementation(() => {
      atLeave = { href: window.location.href, length: window.history.length };
    });
    mocks.queue.push(
      payload(
        '/gate',
        Promise.resolve(
          JSON.stringify({
            status: 307,
            location: 'https://other.example/done',
          }),
        ),
      ),
    );
    await act(async () => {
      await controls.router[mode]('/gate');
      await flush();
    });
    expect(atLeave).toEqual({
      href: new URL('/gate', window.location.origin).href,
      length: initialLength + (mode === 'push' ? 1 : 0),
    });
    expect(leave).toHaveBeenCalledExactlyOnceWith('https://other.example/done');
  },
);

test('an instant redirect chain replaces its already committed entry before leaving', async () => {
  mocks.queue.push({
    ...payload('/one'),
    [getRouteSlotId('/gate')]: <p>Cached gate</p>,
    [ETAGS_ID]: { root: 1, [getRouteSlotId('/gate')]: 1 },
  });
  const view = await mount();
  const initialLength = window.history.length;
  let atLeave: { href: string; length: number } | undefined;
  const leave = vi.spyOn(window.location, 'replace').mockImplementation(() => {
    atLeave = { href: window.location.href, length: window.history.length };
  });
  const incoming = defer<Elements>();
  mocks.queue.push(
    incoming.promise,
    payload(
      '/relay',
      Promise.resolve(
        JSON.stringify({
          status: 307,
          location: 'https://other.example/done',
        }),
      ),
    ),
  );
  let navigating!: Promise<void>;
  await act(async () => {
    navigating = controls.router.push('/gate', { unstable_instant: true });
    await flush();
  });
  expect(view.textContent).toContain('Cached gate');
  expect(window.location.pathname).toBe('/gate');
  expect(window.history.length).toBe(initialLength + 1);
  await act(async () => {
    incoming.resolve(
      payload(
        '/gate',
        Promise.resolve(
          JSON.stringify({
            status: 307,
            location: '/relay',
          }),
        ),
      ),
    );
    await navigating;
    await flush();
  });
  expect(atLeave).toEqual({
    href: new URL('/relay', window.location.origin).href,
    length: initialLength + 1,
  });
  expect(leave).toHaveBeenCalledExactlyOnceWith('https://other.example/done');
});

test('partial intent observers belong to their Root and survive another Router unmounting', async () => {
  const cachesByName = new Map<string, ReturnType<typeof useRouterCache>>();
  const CaptureCache = ({ name }: { name: string }) => {
    const cache = useRouterCache();
    useLayoutEffect(() => {
      cachesByName.set(name, cache);
    }, [cache, name]);
    return null;
  };
  mocks.queue.push(
    {
      ...payload('/one'),
      root: (
        <>
          <CaptureCache name="first" />
          <Children />
        </>
      ),
    },
    {
      ...payload('/two'),
      root: (
        <>
          <CaptureCache name="second" />
          <Children />
        </>
      ),
    },
  );
  const view = document.createElement('div');
  document.body.append(view);
  root = createRoot(view, { onCaughtError: () => {} });
  const second = (
    <section data-root="second">
      <Suspense fallback={null}>
        <Router initialRoute={{ path: '/two', query: '', hash: '' }} />
      </Suspense>
    </section>
  );
  await act(async () => {
    root!.render(
      <>
        <section data-root="first">
          <Suspense fallback={null}>
            <Router initialRoute={{ path: '/one', query: '', hash: '' }} />
          </Suspense>
        </section>
        {second}
      </>,
    );
    await flush();
  });
  mocks.queue.push(
    {
      [INTENT_ID]: Promise.resolve(JSON.stringify({ status: 307, location: '/done' })),
    },
    payload('/done'),
  );
  await act(async () => {
    await cachesByName.get('first')!.fetchRsc(encodeSliceId('sidebar'));
    await flush();
  });
  expect(view.querySelector('[data-root="first"]')?.textContent).toContain('Page /done');
  expect(view.querySelector('[data-root="second"]')?.textContent).toContain('Page /two');
  await act(async () => {
    root!.render(
      <>
        {null}
        {second}
      </>,
    );
    await flush();
  });
  mocks.queue.push(
    {
      [INTENT_ID]: Promise.resolve(JSON.stringify({ status: 307, location: '/last' })),
    },
    payload('/last'),
  );
  await act(async () => {
    await cachesByName.get('second')!.fetchRsc(encodeSliceId('sidebar'));
    await flush();
  });
  expect(view.querySelector('[data-root="second"]')?.textContent).toContain('Page /last');
  expect(window.location.pathname).toBe('/last');
});

test.each([false, true])(
  'an HTTP 404 renders the custom page at the requested URL (instant: %s)',
  async (instant) => {
    mocks.queue.push({
      ...payload('/one'),
      [HAS404_ID]: true,
      [getRouteSlotId('/missing')]: <p>Cached shell /missing</p>,
      [ETAGS_ID]: { root: 1, [getRouteSlotId('/missing')]: 1 },
    });
    const view = await mount();
    const push = vi.spyOn(window.history, 'pushState');
    mocks.queue.push(payload('/missing'), payload('/404'));
    const response = defer<Response>();
    vi.mocked(fetch).mockReturnValueOnce(response.promise);
    let pushed!: Promise<void>;
    await act(async () => {
      pushed = controls.router.push('/missing?q=one#section', {
        unstable_instant: instant,
      });
      await flush();
    });
    await act(async () => {
      response.resolve(new Response('missing static file', { status: 404 }));
      await pushed;
      await flush();
    });
    expect(view.textContent).toContain('Page /404');
    expect(view.textContent).not.toContain('Cached shell /missing');
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(
      '/missing?q=one#section',
    );
    expect(push).toHaveBeenCalledOnce();
  },
);

test('an instant HTTP 404 follow replaces the painted history entry on a server rewrite', async () => {
  mocks.queue.push({
    ...payload('/one'),
    [HAS404_ID]: true,
    [getRouteSlotId('/missing')]: <p>Cached shell /missing</p>,
    [ETAGS_ID]: { root: 1, [getRouteSlotId('/missing')]: 1 },
  });
  const view = await mount();
  const push = vi.spyOn(window.history, 'pushState');
  const replace = vi.spyOn(window.history, 'replaceState');
  mocks.queue.push(payload('/missing'), payload('/recovered'));
  const response = defer<Response>();
  vi.mocked(fetch).mockReturnValueOnce(response.promise);
  let pushed!: Promise<void>;
  await act(async () => {
    pushed = controls.router.push('/missing', { unstable_instant: true });
    await flush();
  });
  expect(view.textContent).toContain('Cached shell /missing');
  expect(window.location.pathname).toBe('/missing');
  await act(async () => {
    response.resolve(new Response('missing static file', { status: 404 }));
    await pushed;
    await flush();
  });
  expect(view.textContent).toContain('Page /recovered');
  expect(window.location.pathname).toBe('/recovered');
  expect(push).toHaveBeenCalledOnce();
  expect(replace).toHaveBeenCalledOnce();
});

class AppBoundary extends Component<{ children: ReactNode }, { error?: unknown }> {
  state: { error?: unknown } = {};
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  render() {
    return this.state.error ? (
      <p role="alert">App fallback: {String(this.state.error)}</p>
    ) : (
      this.props.children
    );
  }
}

test.each(['not-found', 'malformed'] as const)(
  'the root owns the %s intent fallback',
  async (kind) => {
    const pending = defer<string | undefined>();
    mocks.queue.push({
      ...payload('/one', pending.promise),
      root: (
        <section>
          <Probe />
          <header>App header</header>
          <AppBoundary>
            <Children />
          </AppBoundary>
        </section>
      ),
    });
    const view = await mount();
    await act(async () => {
      pending.resolve(kind === 'not-found' ? JSON.stringify({ status: 404 }) : 'invalid JSON');
      await flush();
    });
    expect(view.querySelector('header')?.textContent).toBe('App header');
    expect(view.querySelector('[role="alert"]')?.textContent).toContain(
      kind === 'not-found' ? 'Not Found' : 'SyntaxError',
    );
    expect(view.textContent).not.toContain('Page /one');
  },
);

test('merges and hash changes observe a pending intent once', async () => {
  const pending = deferIntent();
  const then = vi.spyOn(pending.promise, 'then');
  mocks.queue.push(payload('/one', pending.promise));
  await mount();
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await controls.merge({ sidebar: i });
      await controls.router.push(`/one#section-${i}`);
      await flush();
    });
  }
  expect(then).toHaveBeenCalledOnce();
  mocks.queue.push(payload('/two', undefined, true));
  await act(async () => {
    await controls.router.push('/two');
    await flush();
  });
  await act(async () => {
    pending.resolve({ status: 307, location: '/stale' });
    await flush();
  });
  expect(window.location.pathname).toBe('/two');
});

test('an empty response leaves the current route and view unchanged', async () => {
  const intent = deferIntent();
  mocks.queue.push(payload('/one', intent.promise));
  const view = await mount();
  mocks.queue.push({});
  await act(async () => {
    await controls.router.push('/cancelled');
    await flush();
  });
  expect(view.textContent).toContain('Page /one');
  expect(window.location.pathname).toBe('/one');
  mocks.queue.push(payload('/done'));
  await act(async () => {
    intent.resolve({ status: 307, location: '/done' });
    await flush();
  });
  expect(window.location.pathname).toBe('/done');
  expect(view.textContent).toContain('Page /done');
});

test('an empty response retains an already committed instant shell and settles its waiting slots', async () => {
  mocks.queue.push({
    ...payload('/one'),
    [getRouteSlotId('/one')]: <Slot id="body" />,
    [getRouteSlotId('/cancelled')]: (
      <>
        <h1>Cached destination shell</h1>
        <Suspense fallback={<p>Waiting for response</p>}>
          <Slot id="body" />
        </Suspense>
      </>
    ),
    body: <p>Active body</p>,
    [ETAGS_ID]: { root: 1, [getRouteSlotId('/cancelled')]: 1 },
  });
  const view = await mount();
  const response = defer<Elements>();
  mocks.queue.push(response.promise);
  let navigating!: Promise<void>;
  await act(async () => {
    navigating = controls.router.push('/cancelled', { unstable_instant: true });
    await flush();
  });
  expect(window.location.pathname).toBe('/cancelled');
  expect(view.textContent).toContain('Cached destination shell');
  expect(view.textContent).toContain('Waiting for response');
  await act(async () => {
    response.resolve({});
    await navigating;
    await flush();
  });
  expect(window.location.pathname).toBe('/cancelled');
  expect(view.textContent).toContain('Cached destination shell');
  expect(view.textContent).toContain('Active body');
  expect(view.textContent).not.toContain('Waiting for response');
  mocks.queue.push(payload('/done'));
  await act(async () => {
    await controls.router.push('/done');
    await flush();
  });
  expect(window.location.pathname).toBe('/done');
  expect(view.textContent).toContain('Page /done');
});

test('a reload does not restart an instant navigation that has painted', async () => {
  mocks.queue.push({
    ...payload('/one'),
    [getRouteSlotId('/gate')]: <p>Cached gate</p>,
    [ETAGS_ID]: { root: 1, [getRouteSlotId('/gate')]: 1 },
  });
  const view = await mount();
  const response = defer<Elements>();
  mocks.queue.push(response.promise);
  const onSuperseded = vi.fn();
  let navigating!: Promise<void>;
  await act(async () => {
    navigating = controls.router.push('/gate', {
      unstable_instant: true,
      unstable_onSuperseded: onSuperseded,
    });
    await flush();
  });
  expect(view.textContent).toContain('Cached gate');
  await act(async () => {
    await controls.router.reload();
    response.resolve(payload('/gate'));
    await navigating;
    await flush();
  });
  expect(onSuperseded).not.toHaveBeenCalled();
});

test('a late intent cannot supersede a pending reload of the same route', async () => {
  const intent = deferIntent();
  mocks.queue.push(payload('/one', intent.promise));
  const view = await mount();
  const response = defer<Elements>();
  mocks.queue.push(response.promise);
  let reload!: Promise<void>;
  await act(async () => {
    reload = controls.router.reload();
    await flush();
  });
  mocks.queue.push(payload('/stale'));
  await act(async () => {
    intent.resolve({ status: 307, location: '/stale' });
    await flush();
    response.resolve(payload('/one'));
    await reload;
    await flush();
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(window.location.pathname).toBe('/one');
  expect(view.textContent).toContain('Page /one');
});

test('an intent deferred by a cancelled reload still applies to the retained route', async () => {
  const intent = deferIntent();
  mocks.queue.push(payload('/one', intent.promise));
  await mount();
  const response = defer<Elements>();
  mocks.queue.push(response.promise);
  let reload!: Promise<void>;
  await act(async () => {
    reload = controls.router.reload();
    await flush();
  });
  await act(async () => {
    intent.resolve({ status: 307, location: '/done' });
    await flush();
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  mocks.queue.push(payload('/done'));
  await act(async () => {
    response.resolve({});
    await reload;
    await flush();
  });
  expect(window.location.pathname).toBe('/done');
});

test.each([404, 500])(
  'an unrelated slice merge does not retry a failed render (%s)',
  async (status) => {
    const caught = vi.spyOn(ErrorBoundary.prototype, 'componentDidCatch');
    const appRoot = (
      <>
        <Probe />
        <ErrorBoundary>
          <Children />
        </ErrorBoundary>
      </>
    );
    const BrokenPage = vi.fn(() => {
      throw new Error('broken page', {
        cause: new Response(null, { status }),
      });
    });
    mocks.queue.push({ ...payload('/one'), root: appRoot });
    const view = await mount();
    mocks.queue.push({
      ...payload('/two'),
      root: appRoot,
      [getRouteSlotId('/two')]: <BrokenPage />,
    });
    await act(async () => {
      await controls.router.push('/two');
      await flush();
    });
    const attempts = BrokenPage.mock.calls.length;
    const failures = caught.mock.calls.length;
    expect(attempts).toBeGreaterThan(0);
    expect(failures).toBeGreaterThan(0);
    await act(async () => {
      startTransition(() => {
        void controls.merge({ 'slice:sidebar': <p>updated sidebar</p> });
      });
      await flush();
    });
    expect(controls.elements['slice:sidebar']).toBeDefined();
    expect(BrokenPage).toHaveBeenCalledTimes(attempts);
    expect(caught).toHaveBeenCalledTimes(failures);
    expect(view.textContent).toContain(status === 404 ? 'Not Found' : 'Caught an unexpected error');
    mocks.queue.push({ ...payload('/two'), root: appRoot });
    await act(async () => {
      await controls.router.reload();
      await flush();
    });
    expect(view.textContent).toContain('Page /two');
  },
);

test.each(['not-found', 'invalid'] as const)(
  'an unrelated slice merge does not reset an intent error (%s)',
  async (kind) => {
    const caught = vi.spyOn(ErrorBoundary.prototype, 'componentDidCatch');
    const appRoot = (
      <>
        <Probe />
        <ErrorBoundary>
          <Children />
        </ErrorBoundary>
      </>
    );
    mocks.queue.push({ ...payload('/one'), root: appRoot });
    const view = await mount();
    const intent = defer<string>();
    mocks.queue.push({ ...payload('/two', intent.promise), root: appRoot });
    await act(async () => {
      await controls.router.push('/two');
      await flush();
    });
    await act(async () => {
      intent.resolve(kind === 'not-found' ? JSON.stringify({ status: 404 }) : 'invalid');
      await flush();
    });
    const failures = caught.mock.calls.length;
    expect(failures).toBeGreaterThan(0);
    await act(async () => {
      startTransition(() => {
        void controls.merge({ 'slice:sidebar': <p>updated sidebar</p> });
      });
      await flush();
    });
    expect(controls.elements['slice:sidebar']).toBeDefined();
    expect(caught).toHaveBeenCalledTimes(failures);
    expect(view.textContent).toContain(
      kind === 'not-found' ? 'Not Found' : 'Caught an unexpected error',
    );
  },
);

test.each(['/one', '/two'])(
  'the default root boundary recovers at %s without replacing the root',
  async (destination) => {
    const intent = deferIntent();
    const appRoot = (
      <>
        <Probe />
        <ErrorBoundary>
          <Children />
        </ErrorBoundary>
      </>
    );
    mocks.queue.push({ ...payload('/one', intent.promise), root: appRoot });
    const view = await mount();
    await act(async () => {
      intent.resolve({ status: 404 });
      await flush();
    });
    expect(view.textContent).toContain('Not Found');
    expect(view.textContent).not.toContain('Page /one');
    mocks.queue.push({ ...payload(destination), root: appRoot });
    await act(async () => {
      if (destination === '/one') {
        await controls.router.reload();
      } else {
        await controls.router.push(destination);
      }
      await flush();
    });
    expect(view.textContent).toContain('Page ' + destination);
    expect(view.textContent).not.toContain('Not Found');
  },
);

test.each([
  {
    intent: { status: 307, location: '/login' },
    path: '/intermediate',
    target: '/login',
    url: '/login',
    addedEntries: 1,
  },
  {
    intent: { status: 404 },
    path: '/intermediate',
    target: '/404',
    url: '/intermediate',
    addedEntries: 1,
  },
  {
    intent: { status: 307, location: '/login' },
    path: '/one',
    target: '/login',
    url: '/login',
    addedEntries: 0,
  },
  {
    intent: { status: 404 },
    path: '/one',
    target: '/404',
    url: '/one',
    addedEntries: 0,
  },
] as const)(
  'a ready rerender of $path with $intent follows before committing and keeps its action pending',
  async ({ intent, path, target, url, addedEntries }) => {
    mocks.queue.push(payload('/one'));
    const view = await mount();
    const destination = defer<Elements>();
    const historyLength = window.history.length;
    mocks.queue.push(
      {
        ...payload(path, Promise.resolve(JSON.stringify(intent))),
        [getRouteSlotId(path)]: <p>Intermediate rerender screen</p>,
        [HAS404_ID]: true,
        _value: 'saved',
      },
      destination.promise,
    );
    let action!: Promise<unknown>;
    let completed = false;
    await act(async () => {
      action = callServerRsc('actions#save', []).then((value) => {
        completed = true;
        return value;
      });
      await flush();
    });
    expect(view.textContent).toContain('Page /one');
    expect(view.textContent).not.toContain('Intermediate rerender screen');
    expect(window.location.pathname).toBe('/one');
    expect(completed).toBe(false);
    await act(async () => {
      destination.resolve(payload(target));
      expect(await action).toBe('saved');
      await flush();
    });
    expect(view.textContent).toContain('Page ' + target);
    expect(window.location.pathname).toBe(url);
    expect(window.history.length).toBe(historyLength + addedEntries);
  },
);

test.each([
  { kind: 'redirect', committed: false },
  { kind: 'redirect', committed: true },
  { kind: 'notFound', committed: false },
  { kind: 'notFound', committed: true },
] as const)(
  'an origin rerender producing $kind yields to newer navigation (committed: $committed)',
  async ({ kind, committed }) => {
    mocks.queue.push(payload('/one'));
    const view = await mount();
    const actionResponse = defer<Elements>();
    const destination = defer<Elements>();
    mocks.queue.push(actionResponse.promise, destination.promise);
    let action!: Promise<unknown>;
    let navigating!: Promise<void>;
    await act(async () => {
      action = callServerRsc('actions#save', []);
      await flush();
      navigating = controls.router.push('/two');
      await flush();
    });
    if (committed) {
      await act(async () => {
        destination.resolve(payload('/two'));
        await navigating;
        await flush();
      });
    }
    const requests = vi.mocked(fetch).mock.calls.length;
    const router = unstable_defineRouter({
      resolve: async () => ({
        elements: {
          root: { render: () => null },
          route: {
            render: () => {
              if (kind === 'redirect') {
                requestRedirect('/login');
              } else {
                requestNotFound();
              }
              return 'Outdated action result';
            },
          },
        },
      }),
      getHas404: async () => false,
    });
    let elements!: Elements;
    await router.handleRequest(
      {
        type: 'call',
        pathname: '/RSC/F/save',
        fn: async () => {
          requestRefresh();
          return 'saved';
        },
        args: [],
        req: new Request('http://localhost/RSC/F/save', {
          method: 'POST',
          headers: { [ACTION_LOCATION_HEADER]: '/one' },
        }),
      },
      {
        renderRsc: async (data, options) => {
          elements = { ...data, _value: options?.value };
          return new ReadableStream({
            start(controller) {
              controller.close();
            },
          });
        },
        renderHtml: vi.fn(),
        renderHtmlFallback: vi.fn(),
        loadBuildMetadata: vi.fn(),
      },
    );
    expect(elements[IS_ORIGIN_ID]).toBe(true);
    await act(async () => {
      actionResponse.resolve(elements);
      expect(await action).toBe('saved');
      await flush();
    });
    expect(vi.mocked(fetch).mock.calls).toHaveLength(requests);
    expect(window.location.pathname).toBe(committed ? '/two' : '/one');
    expect(view.textContent).toContain(committed ? 'Page /two' : 'Page /one');
    if (!committed) {
      await act(async () => {
        destination.resolve(payload('/two'));
        await navigating;
        await flush();
      });
    }
    expect(window.location.pathname).toBe('/two');
    expect(view.textContent).toContain('Page /two');
  },
);

test('an origin rerender cannot replace a pending reload of the same route', async () => {
  mocks.queue.push(payload('/one'));
  const view = await mount();
  const actionResponse = defer<Elements>();
  const reloadResponse = defer<Elements>();
  mocks.queue.push(actionResponse.promise, reloadResponse.promise);
  let action!: Promise<unknown>;
  let reload!: Promise<void>;
  await act(async () => {
    action = callServerRsc('actions#save', []);
    await flush();
    reload = controls.router.reload();
    await flush();
  });
  await act(async () => {
    actionResponse.resolve({
      ...payload('/one'),
      [IS_ORIGIN_ID]: true,
      [getRouteSlotId('/one')]: <p>Action result</p>,
      _value: 'saved',
    });
    expect(await action).toBe('saved');
    await flush();
  });
  expect(view.textContent).toContain('Page /one');
  expect(view.textContent).not.toContain('Action result');
  await act(async () => {
    reloadResponse.resolve({
      ...payload('/one'),
      [getRouteSlotId('/one')]: <p>Reload result</p>,
    });
    await reload;
    await flush();
  });
  expect(view.textContent).toContain('Reload result');
  expect(view.textContent).not.toContain('Action result');
});
