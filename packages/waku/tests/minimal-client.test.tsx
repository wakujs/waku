// @vitest-environment happy-dom

import {
  Component,
  StrictMode,
  Suspense,
  act,
  use,
  useEffect,
  useState,
} from 'react';
import type { ReactNode } from 'react';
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
import { ETAGS_ID } from '../src/lib/utils-isomorphic/etags.js';
import {
  callServerRsc,
  createBuildIdMismatchForTest,
} from '../src/minimal/client-runtime.js';
import {
  clearInitialRscEntries,
  getInitialRscEntry,
} from '../src/minimal/client-utils/initial-rsc-store.js';
import {
  clearRootCachedEtags,
  getDefaultRootStore,
  registerRootStore,
} from '../src/minimal/client-utils/root-store.js';
import {
  Children_UNSTABLE as Children,
  Root_UNSTABLE as Root,
  Slot_UNSTABLE as Slot,
  unstable_shouldReloadForBuildIdMismatch as shouldReloadForBuildIdMismatch,
  useFetchRsc_UNSTABLE,
  useMergeElements_UNSTABLE,
} from '../src/minimal/client.js';

type CallServer = (
  serverFunctionId: string,
  args: unknown[],
) => Promise<unknown>;

const mocks = vi.hoisted(() => ({
  createFromFetch:
    vi.fn<
      (
        responsePromise: Promise<Response>,
        options?: { callServer?: CallServer },
      ) => Promise<Record<string, unknown>>
    >(),
  encodeReply:
    vi.fn<(value: unknown) => Promise<string | URLSearchParams | FormData>>(),
  createTemporaryReferenceSet: vi.fn<() => Map<string, unknown>>(),
}));

vi.mock('react-server-dom-webpack/client', () => ({
  default: {
    createFromFetch: mocks.createFromFetch,
    encodeReply: mocks.encodeReply,
    createTemporaryReferenceSet: mocks.createTemporaryReferenceSet,
  },
}));

const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const resolvedThenable = <T,>(value: T): Promise<T> =>
  Object.assign(Promise.resolve(value), {
    status: 'fulfilled' as const,
    value,
  });

const useRefetch = () => {
  const fetchRsc = useFetchRsc_UNSTABLE();
  const mergeElements = useMergeElements_UNSTABLE();
  return (rscPath: string, rscParams?: unknown) =>
    mergeElements(fetchRsc(rscPath, rscParams));
};

type Refetch = ReturnType<typeof useRefetch>;

const stubFetch = () =>
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 200 }));

let fetchRsc: ReturnType<typeof useFetchRsc_UNSTABLE>;

beforeAll(async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const Probe = () => {
    const rootlessFetch = useFetchRsc_UNSTABLE();
    useEffect(() => {
      fetchRsc = rootlessFetch;
    });
    return null;
  };
  const root = createRoot(document.createElement('div'));
  await act(async () => {
    root.render(<Probe />);
  });
  act(() => root.unmount());
});

afterAll(() => {
  delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
});

beforeEach(() => {
  mocks.createFromFetch.mockReset();
  mocks.createFromFetch.mockImplementation(async (responsePromise) => {
    const response = await responsePromise;
    return { _value: null, text: await response.text() };
  });
  mocks.encodeReply.mockResolvedValue('');
  mocks.createTemporaryReferenceSet.mockReturnValue(new Map());
});

afterEach(() => {
  clearInitialRscEntries();
  delete (globalThis as any).__WAKU_PREFETCHED__;
  vi.unstubAllGlobals();
  sessionStorage.clear();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('minimal/client fetch', () => {
  test('a cancelled Slot leaves siblings mounted and recovers when its element changes', async () => {
    const cancellation = Object.assign(new Error('Flight error'), {
      digest: 'WAKU_CANCEL_RENDER',
    });
    const Cancelled = () => {
      throw cancellation;
    };
    mocks.createFromFetch.mockReturnValue(
      resolvedThenable({ main: <Cancelled />, sibling: 'sibling' }),
    );
    stubFetch();
    let merge!: ReturnType<typeof useMergeElements_UNSTABLE>;
    const Probe = () => {
      const mergeElements = useMergeElements_UNSTABLE();
      useEffect(() => {
        merge = mergeElements;
      }, [mergeElements]);
      return null;
    };
    const caught = vi.fn();
    const container = document.createElement('div');
    const root = createRoot(container, { onCaughtError: caught });
    try {
      await act(async () =>
        root.render(
          <Root initialRscPath="cancel">
            <Probe />
            <Slot id="main" />
            <Slot id="sibling" />
          </Root>,
        ),
      );
      expect(container.textContent).toBe('sibling');
      expect(caught).toHaveBeenCalledWith(cancellation, expect.anything());
      await act(async () => {
        await merge(Promise.resolve({ main: 'recovered' }));
      });
      expect(container.textContent).toBe('recoveredsibling');
    } finally {
      act(() => root.unmount());
    }
  });

  test('a cancelled update retains Slot content and preserves subsequent edits on recovery', async () => {
    const cancellation = Object.assign(new Error('Flight error'), {
      digest: 'WAKU_CANCEL_RENDER',
    });
    const Cancelled = () => {
      throw cancellation;
    };
    const mounted = vi.fn();
    const Counter = ({ label }: { label: string }) => {
      const [count, setCount] = useState(0);
      useEffect(() => {
        mounted();
      }, []);
      return (
        <button onClick={() => setCount(count + 1)}>
          {label}:{count}
        </button>
      );
    };
    mocks.createFromFetch.mockReturnValue(
      resolvedThenable({
        main: <Counter key="content" label="original" />,
        sibling: 'sibling',
      }),
    );
    stubFetch();
    let merge!: ReturnType<typeof useMergeElements_UNSTABLE>;
    const Probe = () => {
      const fn = useMergeElements_UNSTABLE();
      useEffect(() => {
        merge = fn;
      }, [fn]);
      return null;
    };
    const container = document.createElement('div');
    const root = createRoot(container, { onCaughtError: () => {} });
    try {
      await act(async () => {
        root.render(
          <Root initialRscPath="update-cancel">
            <Probe />
            <Slot id="main" />
            <Slot id="sibling" />
          </Root>,
        );
      });
      await act(async () => {
        await merge(
          Promise.resolve({ main: <Cancelled />, sibling: 'updated sibling' }),
        );
      });
      expect(container.textContent).toBe('original:0updated sibling');
      await act(async () => {
        container.querySelector('button')!.click();
      });
      expect(container.textContent).toBe('original:1updated sibling');
      const mountCount = mounted.mock.calls.length;
      await act(async () => {
        await merge(
          Promise.resolve({
            main: <Counter key="content" label="recovered" />,
          }),
        );
      });
      expect(container.textContent).toBe('recovered:1updated sibling');
      expect(mounted).toHaveBeenCalledTimes(mountCount);
    } finally {
      act(() => root.unmount());
    }
  });

  test.each([false, true])(
    'a late cancellation clears an unfinished Slot and permits recovery (retained: %s)',
    async (retained) => {
      const cancellation = Object.assign(new Error('Flight error'), {
        digest: 'WAKU_CANCEL_RENDER',
      });
      const gate = Promise.withResolvers<string>();
      const Pending = () => use(gate.promise);
      const Cancelled = () => {
        throw cancellation;
      };
      mocks.createFromFetch.mockReturnValue(
        resolvedThenable({ main: 'original', sibling: 'sibling' }),
      );
      stubFetch();
      let merge!: ReturnType<typeof useMergeElements_UNSTABLE>;
      const Probe = () => {
        const fn = useMergeElements_UNSTABLE();
        useEffect(() => {
          merge = fn;
        }, [fn]);
        return null;
      };
      class AppBoundary extends Component<
        { children: ReactNode },
        { failed: boolean }
      > {
        state = { failed: false };
        static getDerivedStateFromError() {
          return { failed: true };
        }
        render() {
          return this.state.failed ? 'app fallback' : this.props.children;
        }
      }
      const container = document.createElement('div');
      const root = createRoot(container, { onCaughtError: () => {} });
      try {
        await act(async () => {
          root.render(
            <AppBoundary>
              <Root initialRscPath="late-cancel">
                <Probe />
                <Slot id="main" />
                <Slot id="sibling" />
              </Root>
            </AppBoundary>,
          );
        });
        expect(container.textContent).toBe('originalsibling');
        await act(async () => {
          await merge(
            Promise.resolve({
              main: (
                <Suspense fallback="loading">
                  <Pending />
                </Suspense>
              ),
            }),
          );
        });
        expect(container.textContent).toBe('loadingsibling');
        if (retained) {
          await act(async () => {
            await merge(Promise.resolve({ main: <Cancelled /> }));
          });
          expect(container.textContent).toBe('loadingsibling');
        }
        await act(async () => {
          gate.reject(cancellation);
        });
        expect(container.textContent).toBe('sibling');
        await act(async () => {
          await merge(Promise.resolve({ main: 'recovered' }));
        });
        expect(container.textContent).toBe('recoveredsibling');
      } finally {
        act(() => root.unmount());
      }
    },
  );

  test('a cancelled Slot renders its retained element with current client children', async () => {
    const Cancelled = vi.fn(() => {
      throw Object.assign(new Error('Flight error'), {
        digest: 'WAKU_CANCEL_RENDER',
      });
    });
    mocks.createFromFetch.mockReturnValue(
      resolvedThenable({
        main: (
          <main>
            <Children />
          </main>
        ),
      }),
    );
    stubFetch();
    let merge!: ReturnType<typeof useMergeElements_UNSTABLE>;
    let setLabel!: (label: string) => void;
    const App = () => {
      const mergeElements = useMergeElements_UNSTABLE();
      const [label, updateLabel] = useState('original');
      useEffect(() => {
        merge = mergeElements;
        setLabel = updateLabel;
      }, [mergeElements]);
      return <Slot id="main">{label}</Slot>;
    };
    const container = document.createElement('div');
    const root = createRoot(container, { onCaughtError: () => {} });
    try {
      await act(async () => {
        root.render(
          <Root initialRscPath="cancel-children">
            <App />
          </Root>,
        );
      });
      expect(container.querySelector('main')?.textContent).toBe('original');
      await act(async () => {
        await merge(Promise.resolve({ main: <Cancelled /> }));
      });
      const attempts = Cancelled.mock.calls.length;
      expect(attempts).toBeGreaterThan(0);
      await act(async () => {
        setLabel('updated');
      });
      expect(container.querySelector('main')?.textContent).toBe('updated');
      expect(Cancelled).toHaveBeenCalledTimes(attempts);
    } finally {
      act(() => root.unmount());
    }
  });

  test('a cancelled Slot id change retains its displayed content and accepts another id', async () => {
    const Cancelled = () => {
      throw Object.assign(new Error('Flight error'), {
        digest: 'WAKU_CANCEL_RENDER',
      });
    };
    mocks.createFromFetch.mockReturnValue(
      resolvedThenable({ a: 'page A', b: <Cancelled />, c: 'page C' }),
    );
    stubFetch();
    let select!: (id: string) => void;
    const App = () => {
      const [id, setId] = useState('a');
      useEffect(() => {
        select = setId;
      }, []);
      return (
        <Root initialRscPath="cancel-id-change">
          <Slot id={id} />
        </Root>
      );
    };
    const container = document.createElement('div');
    const root = createRoot(container, { onCaughtError: () => {} });
    try {
      await act(async () => {
        root.render(<App />);
      });
      expect(container.textContent).toBe('page A');
      await act(async () => {
        select('b');
      });
      expect(container.textContent).toBe('page A');
      await act(async () => {
        select('c');
      });
      expect(container.textContent).toBe('page C');
    } finally {
      act(() => root.unmount());
    }
  });

  test('a Slot propagates application errors to the app error boundary', async () => {
    const failure = new Error('application failure');
    const Broken = () => {
      throw failure;
    };
    mocks.createFromFetch.mockReturnValue(
      resolvedThenable({ main: <Broken /> }),
    );
    stubFetch();
    class AppBoundary extends Component<
      { children: ReactNode },
      { failed: boolean }
    > {
      state = { failed: false };
      static getDerivedStateFromError(error: unknown) {
        expect(error).toBe(failure);
        return { failed: true };
      }
      render() {
        return this.state.failed ? 'app fallback' : this.props.children;
      }
    }
    const container = document.createElement('div');
    const root = createRoot(container, { onCaughtError: vi.fn() });
    try {
      await act(async () =>
        root.render(
          <Root initialRscPath="failure">
            <AppBoundary>
              <Slot id="main" />
            </AppBoundary>
          </Root>,
        ),
      );
      expect(container.textContent).toBe('app fallback');
    } finally {
      act(() => root.unmount());
    }
  });

  test('a fetch returns the decoded elements', async () => {
    // Minimal only fetches + decodes and hands the promise back to the caller.
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response('prefetched'),
    );
    vi.stubGlobal('fetch', fetchMock);
    const rscParams = new URLSearchParams({ query: 'x=1' });

    const elements = await fetchRsc('R/next.txt', rscParams);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mocks.createFromFetch).toHaveBeenCalledTimes(1);
    expect(elements).toEqual({ text: 'prefetched' });
  });

  test('each fetch issues a new request for the same input', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('x'));
    vi.stubGlobal('fetch', fetchMock);
    const rscParams = new URLSearchParams({ query: 'x=1' });

    await fetchRsc('R/next.txt', rscParams);
    await fetchRsc('R/next.txt', rscParams);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mocks.createFromFetch).toHaveBeenCalledTimes(2);
  });

  test('Root releases its initial fetch after committing', async () => {
    mocks.createFromFetch.mockReturnValue(
      resolvedThenable({ _value: null, App: 'app' }),
    );
    stubFetch();
    const rscParams = { value: 1 };
    const render = async () => {
      const root = createRoot(document.createElement('div'));
      await act(async () => {
        root.render(
          <StrictMode>
            <Root initialRscPath="R/app.txt" initialRscParams={rscParams}>
              <Suspense fallback={null}>
                <Slot id="App" />
              </Suspense>
            </Root>
          </StrictMode>,
        );
      });
      return root;
    };

    const firstRoot = await render();
    expect(mocks.createFromFetch).toHaveBeenCalledTimes(1);
    act(() => firstRoot.unmount());

    const secondRoot = await render();
    expect(mocks.createFromFetch).toHaveBeenCalledTimes(2);
    act(() => secondRoot.unmount());
  });

  test('bounds uncommitted initial fetches', () => {
    const first = getInitialRscEntry('0', undefined, () => Promise.resolve({}));
    for (let index = 1; index <= 32; index += 1) {
      void getInitialRscEntry(String(index), undefined, () =>
        Promise.resolve({}),
      );
    }
    const create = vi.fn(() => Promise.resolve({}));

    expect(getInitialRscEntry('0', undefined, create)).not.toBe(first);
    expect(create).toHaveBeenCalledOnce();
  });

  test('a Root that suspended on its initial fetch gets the rejection, not another fetch', async () => {
    mocks.createFromFetch.mockImplementation(() =>
      Promise.reject(new Error('failed')),
    );
    stubFetch();
    class Catch extends Component<
      { children: ReactNode },
      { error?: unknown }
    > {
      constructor(props: { children: ReactNode }) {
        super(props);
        this.state = {};
      }
      static getDerivedStateFromError(error: unknown) {
        return { error };
      }
      render() {
        return 'error' in this.state
          ? String(this.state.error)
          : this.props.children;
      }
    }

    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <Root initialRscPath="R/app.txt">
          <Catch>
            <Slot id="App" />
          </Catch>
        </Root>,
      );
    });

    expect(container.textContent).toBe('Error: failed');
    expect(mocks.createFromFetch).toHaveBeenCalledOnce();

    act(() => root.unmount());
  });

  test('server actions use the current fetch, not the one elements decoded with', async () => {
    // Capture the callServer baked into the fetched elements.
    let callServer: CallServer | undefined;
    mocks.createFromFetch.mockImplementation((_responsePromise, options) => {
      callServer ??= options?.callServer;
      return Promise.resolve({ _value: null });
    });

    const prefetchFetch = vi.fn<typeof fetch>(async () => new Response('p'));
    const actionFetch = vi.fn<typeof fetch>(async () => new Response('n'));

    // Fetch elements with one fetch...
    vi.stubGlobal('fetch', prefetchFetch);
    await fetchRsc('R/page.txt');
    // ...then the app registers a different fetch.
    vi.stubGlobal('fetch', actionFetch);

    // A server action must use the currently registered fetch: the callServer
    // closure does not pin the fetch the prefetch was decoded with.
    await callServer!('actions#doThing', []);

    expect(prefetchFetch).toHaveBeenCalledTimes(1); // only the prefetch request
    expect(actionFetch).toHaveBeenCalledTimes(1); // the server action request
  });
});

describe('minimal/client transport failures', () => {
  const redirectedResponse = (url: string) =>
    ({
      redirected: true,
      url,
      ok: true,
      status: 200,
      text: async () => 'the payload',
    }) as unknown as Response;

  test('a redirect within the rsc endpoint is decoded as the payload', async () => {
    vi.stubGlobal('fetch', async () =>
      redirectedResponse(`${window.location.origin}/RSC/R/exists.txt`),
    );

    // decoded from the response the redirect landed on
    await expect(fetchRsc('R/redirect.txt')).resolves.toMatchObject({
      text: 'the payload',
    });
  });

  test('a redirect the fetch did not follow is reported as a status', async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        ({
          redirected: false,
          url: `${window.location.origin}/RSC/R/next.txt`,
          ok: false,
          status: 307,
          statusText: 'Temporary Redirect',
          headers: new Headers({ location: '/login' }),
          text: async () => '',
        }) as unknown as Response,
    );

    const error = await fetchRsc('R/next.txt').catch((e: unknown) => e);

    // waku never reads Location, so a fetch enhancer using redirect: 'manual'
    // is not supported. Decided 2026-07-30; revisit with a real use case.
    expect(error).toMatchObject({
      message: 'Temporary Redirect',
      cause: { status: 307 },
    });
  });

  test('a redirected response is decoded like any other', async () => {
    // where the response came from does not matter, only what it carries
    const url = 'https://login.example/anywhere';
    vi.stubGlobal('fetch', async () => redirectedResponse(url));
    mocks.createFromFetch.mockResolvedValueOnce({ App: 'ok' });

    await expect(fetchRsc('R/next.txt')).resolves.toEqual({
      App: 'ok',
    });
  });

  test('an rscPath that a URL path does not keep rejects without a request', async () => {
    const fetchFn = vi.fn();
    vi.stubGlobal('fetch', fetchFn);

    await expect(fetchRsc('../uploads/avatar')).rejects.toThrow(
      'Invalid rscPath',
    );
    expect(fetchFn).not.toHaveBeenCalled();
  });

  test('a refused rscPath rejects the response, which closes the dev debug channel', async () => {
    await fetchRsc('../uploads/avatar').catch(() => {});

    await expect(mocks.createFromFetch.mock.calls[0]?.[0]).rejects.toThrow(
      'Invalid rscPath',
    );
  });

  test('a network error passes through unchanged', async () => {
    const failure = new TypeError('Failed to fetch');
    vi.stubGlobal('fetch', () => Promise.reject(failure));

    const error = await fetchRsc('R/next.txt').catch((e: unknown) => e);

    expect(error).toBe(failure);
    expect((error as Error).message).toBe('Failed to fetch');
  });

  test('any other failure passes through untouched', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.reject(new DOMException('Aborted', 'AbortError')),
    );
    const aborted = await fetchRsc('R/next.txt').catch((e: unknown) => e);

    expect((aborted as Error).name).toBe('AbortError');

    // an app's own failure (a fetch enhancer, an unserializable argument)
    // reaches the caller as it is
    const appError = new Error('could not serialize');
    vi.stubGlobal('fetch', () => Promise.reject(appError));
    const thrown = await fetchRsc('R/other.txt').catch((e: unknown) => e);

    expect(thrown).toBe(appError);
  });
});

describe('minimal/client server actions', () => {
  test('returned elements re-render the tree', async () => {
    mocks.createFromFetch.mockReturnValueOnce(resolvedThenable({ App: 'A' }));
    stubFetch();

    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <Root initialRscPath="R/app.txt">
          <Suspense fallback={null}>
            <Slot id="App" />
          </Suspense>
        </Root>,
      );
    });
    expect(container.textContent).toBe('A');

    // A server action returns an updated slot and a return value.
    mocks.createFromFetch.mockResolvedValueOnce({
      _value: 'result',
      _buildId: 'build',
      [ETAGS_ID]: { App: 'v' },
      App: 'B',
    });
    let value: unknown;
    await act(async () => {
      value = await callServerRsc('actions#do', []);
    });

    expect(value).toBe('result');
    expect(container.textContent).toBe('B');
    expect(getDefaultRootStore()?.etags).toEqual({ App: 'v' });

    act(() => root.unmount());
  });

  test('a server action returning elements throws when no Root is mounted', async () => {
    // The merge must fail loudly (not silently drop) when there is no
    // default Root bridge, so timing/wiring bugs surface.
    mocks.createFromFetch.mockResolvedValueOnce({ _value: 'v', foo: 'FOO' });
    stubFetch();

    await expect(callServerRsc('actions#do', [])).rejects.toThrow(
      'Server function returned elements without a mounted Root component',
    );
  });

  test('a value-only action needs no Root, whatever reserved keys it carries', async () => {
    mocks.createFromFetch.mockResolvedValueOnce({
      _value: 'v',
      _buildId: 'build',
    });
    stubFetch();

    await expect(callServerRsc('actions#do', [])).resolves.toBe('v');
  });

  test('a call whose only argument is a URLSearchParams is posted', async () => {
    mocks.createFromFetch.mockResolvedValueOnce({ _value: 'v' });
    const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => {
      return new Response('{}');
    });
    vi.stubGlobal('fetch', fetchMock);
    const args = [new URLSearchParams({ user: 'alice' })];

    await callServerRsc('actions#do', args);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).not.toContain('alice');
    expect(init?.method).toBe('POST');
    expect(mocks.encodeReply.mock.calls[0]![0]).toBe(args);
  });

  test('an action response targets its request-time Root', async () => {
    let resolveAction: (value: Record<string, unknown>) => void = () => {};
    mocks.createFromFetch.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveAction = resolve;
      }),
    );
    stubFetch();
    const firstSetElements = vi.fn();
    const secondSetElements = vi.fn();
    const unregisterFirst = registerRootStore({
      setElements: firstSetElements,
      etags: { App: 'first' },
      rscEnhancers: [],
      fetchRsc: vi.fn(),
    });

    const action = callServerRsc('actions#do', []);
    const unregisterSecond = registerRootStore({
      setElements: secondSetElements,
      etags: { App: 'second' },
      rscEnhancers: [],
      fetchRsc: vi.fn(),
    });
    resolveAction({ _value: 'result', App: 'updated' });

    try {
      await expect(action).resolves.toBe('result');
      expect(firstSetElements).toHaveBeenCalledOnce();
      expect(secondSetElements).not.toHaveBeenCalled();
    } finally {
      unregisterSecond();
      unregisterFirst();
    }
  });

  test('an action response is not retargeted after its Root unmounts', async () => {
    let resolveAction: (value: Record<string, unknown>) => void = () => {};
    mocks.createFromFetch.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveAction = resolve;
      }),
    );
    stubFetch();
    const firstSetElements = vi.fn();
    const secondSetElements = vi.fn();
    const unregisterFirst = registerRootStore({
      setElements: firstSetElements,
      etags: { App: 'first' },
      rscEnhancers: [],
      fetchRsc: vi.fn(),
    });

    const action = callServerRsc('actions#do', []);
    unregisterFirst();
    const unregisterSecond = registerRootStore({
      setElements: secondSetElements,
      etags: { App: 'second' },
      rscEnhancers: [],
      fetchRsc: vi.fn(),
    });
    resolveAction({ _value: 'result', App: 'updated' });

    try {
      await expect(action).resolves.toBe('result');
      expect(firstSetElements).toHaveBeenCalledOnce();
      expect(secondSetElements).not.toHaveBeenCalled();
    } finally {
      unregisterSecond();
    }
  });

  test('HMR clears cached etags from every mounted Root', () => {
    const first = {
      setElements: vi.fn(),
      etags: { App: 'first' },
      rscEnhancers: [],
      fetchRsc: vi.fn(),
    };
    const second = {
      setElements: vi.fn(),
      etags: { App: 'second' },
      rscEnhancers: [],
      fetchRsc: vi.fn(),
    };
    const unregisterFirst = registerRootStore(first);
    const unregisterSecond = registerRootStore(second);

    try {
      clearRootCachedEtags();
      expect(first.etags).toEqual({});
      expect(second.etags).toEqual({});
    } finally {
      unregisterSecond();
      unregisterFirst();
    }
  });

  test('a descendant mount effect can call a server action', async () => {
    mocks.createFromFetch
      .mockResolvedValueOnce({ _value: null })
      .mockResolvedValueOnce({ _value: 'result', App: 'updated' });
    stubFetch();
    let action: Promise<unknown> | undefined;
    const ActionOnMount = () => {
      useEffect(() => {
        action = callServerRsc('actions#do', []);
        void action.catch(() => {});
      }, []);
      return null;
    };
    const root = createRoot(document.createElement('div'));

    try {
      await act(async () => {
        root.render(
          <Root>
            <ActionOnMount />
          </Root>,
        );
      });
      await expect(action).resolves.toBe('result');
    } finally {
      act(() => root.unmount());
    }
  });
});

describe('minimal/client build id mismatch', () => {
  test('a stale build id rejects', async () => {
    vi.stubEnv('WAKU_BUILD_ID', 'build-1');
    mocks.createFromFetch.mockResolvedValueOnce({
      _value: null,
      _buildId: 'build-2',
    });
    stubFetch();

    const error = await fetchRsc('R/z.txt').catch((e: unknown) => e);

    expect(shouldReloadForBuildIdMismatch(error)).toBe(true);
  });

  test("a Root's initial fetch reloads on a stale build id", async () => {
    vi.stubEnv('WAKU_BUILD_ID', 'build-1');
    mocks.createFromFetch.mockResolvedValueOnce({
      _value: null,
      _buildId: 'build-2',
    });
    stubFetch();
    const reload = vi
      .spyOn(window.location, 'reload')
      .mockImplementation(() => {});
    const root = createRoot(document.createElement('div'));
    try {
      await act(async () => {
        root.render(
          <Root>
            <Slot id="App" />
          </Root>,
        );
        await wait();
      });

      expect(reload).toHaveBeenCalledOnce();
    } finally {
      act(() => root.unmount());
      reload.mockRestore();
    }
  });

  test('a server function call reloads on a stale build id', async () => {
    vi.stubEnv('WAKU_BUILD_ID', 'build-1');
    mocks.createFromFetch.mockResolvedValueOnce({
      _value: null,
      _buildId: 'build-2',
    });
    stubFetch();
    const reload = vi
      .spyOn(window.location, 'reload')
      .mockImplementation(() => {});
    try {
      void callServerRsc('file#action', []);
      await wait();

      expect(reload).toHaveBeenCalledOnce();
    } finally {
      reload.mockRestore();
    }
  });

  test('a stale build id reloads once for a build and then rejects', async () => {
    vi.stubEnv('WAKU_BUILD_ID', 'build-1');
    mocks.createFromFetch.mockResolvedValue({
      _value: null,
      _buildId: 'build-0',
    });
    stubFetch();
    const reload = vi
      .spyOn(window.location, 'reload')
      .mockImplementation(() => {});
    try {
      void callServerRsc('file#action', []);
      await wait();
      const error = await callServerRsc('file#action', []).catch(
        (e: unknown) => e,
      );

      expect(reload).toHaveBeenCalledOnce();
      expect(error).toEqual(createBuildIdMismatchForTest());

      vi.stubEnv('WAKU_BUILD_ID', 'build-2');
      void callServerRsc('file#action', []);
      await wait();

      expect(reload).toHaveBeenCalledTimes(2);
    } finally {
      reload.mockRestore();
    }
  });

  test('a build that has reloaded stays reloaded after another build reloads', () => {
    const error = createBuildIdMismatchForTest();

    vi.stubEnv('WAKU_BUILD_ID', 'build-1');
    expect(shouldReloadForBuildIdMismatch(error)).toBe(true);
    vi.stubEnv('WAKU_BUILD_ID', 'build-2');
    expect(shouldReloadForBuildIdMismatch(error)).toBe(true);
    vi.stubEnv('WAKU_BUILD_ID', 'build-1');
    expect(shouldReloadForBuildIdMismatch(error)).toBe(false);
  });

  test('a decision that is not limited to once counts as the reload of its build', async () => {
    vi.stubEnv('WAKU_BUILD_ID', 'build-1');
    const error = createBuildIdMismatchForTest();

    expect(shouldReloadForBuildIdMismatch(error, true)).toBe(true);
    expect(shouldReloadForBuildIdMismatch(error, true)).toBe(true);
    expect(shouldReloadForBuildIdMismatch(error)).toBe(false);
  });

  test('a stale build id reloads every time without sessionStorage', async () => {
    vi.stubEnv('WAKU_BUILD_ID', 'build-1');
    mocks.createFromFetch.mockResolvedValue({
      _value: null,
      _buildId: 'build-0',
    });
    stubFetch();
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('sessionStorage is disabled');
      },
    });
    const reload = vi
      .spyOn(window.location, 'reload')
      .mockImplementation(() => {});
    try {
      void callServerRsc('file#action', []);
      await wait();
      void callServerRsc('file#action', []);
      await wait();

      expect(reload).toHaveBeenCalledTimes(2);
    } finally {
      reload.mockRestore();
    }
  });

  test('a matching build id resolves', async () => {
    vi.stubEnv('WAKU_BUILD_ID', 'build-1');
    mocks.createFromFetch.mockResolvedValueOnce({
      _value: null,
      _buildId: 'build-1',
    });
    stubFetch();

    await expect(fetchRsc('R/y.txt')).resolves.toBeDefined();
  });
});

describe('minimal/client refetch scenarios', () => {
  // No-router scenario tests for refetch's merge behavior.
  const mount = async (
    initial: Record<string, unknown>,
    ui: (refetchRef: { current?: Refetch }) => ReactNode,
  ) => {
    mocks.createFromFetch.mockReturnValueOnce(resolvedThenable(initial));
    stubFetch();
    const refetchRef: { current?: Refetch } = {};
    const Probe = () => {
      const refetch = useRefetch();
      useEffect(() => {
        refetchRef.current = refetch;
      });
      return null;
    };
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <Root initialRscPath="R/app.txt">
          {ui(refetchRef)}
          <Probe />
        </Root>,
      );
    });
    return {
      container,
      refetch: () => refetchRef.current!,
      unmount: () => act(() => root.unmount()),
    };
  };

  test('suspend: a default slot suspends on b, then shows b', async () => {
    const view = await mount({ _value: null, main: 'M1' }, () => (
      <Suspense fallback={<span>loading</span>}>
        <Slot id="main" />
      </Suspense>
    ));
    expect(view.container.textContent).toBe('M1');

    let resolveB: (value: Record<string, unknown>) => void = () => {};
    mocks.createFromFetch.mockReturnValueOnce(
      new Promise<Record<string, unknown>>((resolve) => {
        resolveB = resolve;
      }),
    );
    await act(async () => {
      void view.refetch()('R/next.txt');
    });
    expect(view.container.textContent).toBe('loading');

    await act(async () => {
      resolveB({ main: 'M2' });
      await wait();
    });
    expect(view.container.textContent).toBe('M2');

    view.unmount();
  });

  test('a merge that fails while an earlier one waits is not left unhandled', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const view = await mount({ main: 'M1' }, () => (
      <Suspense fallback={<span>loading</span>}>
        <Slot id="main" />
      </Suspense>
    ));
    const first = Promise.withResolvers<Record<string, unknown>>();

    await act(async () => {
      mocks.createFromFetch.mockReturnValueOnce(first.promise);
      mocks.createFromFetch.mockReturnValueOnce(
        Promise.reject(new Error('offline')),
      );
      void view.refetch()('R/first.txt');
      void view.refetch()('R/second.txt');
    });
    await wait();
    process.off('unhandledRejection', unhandled);

    expect(unhandled).not.toHaveBeenCalled();
    await act(async () => {
      first.resolve({ main: 'M2' });
      await wait();
    });
    view.unmount();
  });

  // createFromFetch says it returns a promise, but hands back a pending
  // thenable whose `then` returns nothing
  const pendingThenable = (value: Record<string, unknown>) => {
    const resolvers: ((v: Record<string, unknown>) => void)[] = [];
    return {
      thenable: {
        then(resolve: (v: Record<string, unknown>) => void) {
          resolvers.push(resolve);
        },
      } as unknown as Promise<Record<string, unknown>>,
      settle: () => resolvers.forEach((resolve) => resolve(value)),
    };
  };

  test('a decoded payload comes back chainable, not as react gave it', async () => {
    const { thenable, settle } = pendingThenable({ _value: null, page: 'P2' });
    mocks.createFromFetch.mockReturnValue(thenable);
    stubFetch();

    // a thenable would return undefined from then, so this would throw
    const chained = fetchRsc('R/next.txt')
      .then((elements) => elements)
      .finally(() => {});
    await wait();
    settle();

    await expect(chained).resolves.toMatchObject({ page: 'P2' });
  });

  test('new key: a slot b introduces suspends, then shows b', async () => {
    let mountExtra = () => {};
    const view = await mount({ _value: null, main: 'M1' }, (ref) => {
      const Holder = () => {
        const refetch = useRefetch();
        const [extra, setExtra] = useState(false);
        useEffect(() => {
          ref.current = refetch;
          mountExtra = () => setExtra(true);
        });
        return extra ? (
          <Suspense fallback={<span>loading</span>}>
            <Slot id="extra" />
          </Suspense>
        ) : null;
      };
      return <Holder />;
    });
    expect(view.container.textContent).toBe('');

    let resolveB: (value: Record<string, unknown>) => void = () => {};
    mocks.createFromFetch.mockReturnValueOnce(
      new Promise<Record<string, unknown>>((resolve) => {
        resolveB = resolve;
      }),
    );
    await act(async () => {
      void view.refetch()('R/next.txt');
    });
    await act(async () => {
      mountExtra();
    });
    // `extra` is not in a; the merged map suspends on b until it arrives.
    expect(view.container.textContent).toBe('loading');

    await act(async () => {
      resolveB({ main: 'M1', extra: 'X' });
      await wait();
    });
    expect(view.container.textContent).toBe('X');

    view.unmount();
  });

  test('hold on omit: keeps a slot a had when b omits it', async () => {
    const view = await mount(
      { _value: null, kept: 'K1', changed: 'C1' },
      () => (
        <Suspense fallback={null}>
          <Slot id="kept" />
          <Slot id="changed" />
        </Suspense>
      ),
    );
    expect(view.container.textContent).toBe('K1C1');

    // b omits `kept` and refreshes `changed`.
    mocks.createFromFetch.mockReturnValueOnce(
      resolvedThenable({ changed: 'C2' }),
    );
    await act(async () => {
      await view.refetch()('R/next.txt');
    });
    // `kept` holds its old value (b omitted it); `changed` swaps to C2.
    expect(view.container.textContent).toBe('K1C2');

    view.unmount();
  });
});
