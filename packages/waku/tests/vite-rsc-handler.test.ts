import { afterEach, expect, test, vi } from 'vitest';
import type { Handlers } from '../src/lib/types.js';
import { DEBUG_ID_HEADER } from '../src/lib/utils-isomorphic/react-debug-channel.js';
import { cancelRender } from '../src/lib/utils-isomorphic/render-cancellation.js';
import { createServerEntryAdapter } from '../src/lib/vite-rsc/handler.js';
import {
  requestNotFound,
  unstable_defineRouter,
} from '../src/router/server.js';

const mocks = vi.hoisted(() => ({
  render: vi.fn(
    (_data: unknown, _options?: object) =>
      new ReadableStream({ start: (c) => c.close() }),
  ),
  loadServerAction: vi.fn(),
}));
vi.mock('@vitejs/plugin-rsc/rsc/server', () => ({
  createTemporaryReferenceSet: () => new Map(),
  decodeAction: vi.fn(),
  decodeFormState: vi.fn(),
  decodeReply: vi.fn(),
  loadServerAction: mocks.loadServerAction,
  renderToReadableStream: mocks.render,
}));
vi.mock('virtual:vite-rsc-waku/build-metadata', () => ({
  buildMetadata: new Map(),
}));
vi.mock('virtual:vite-rsc-waku/config', async () => {
  const { resolveConfig } = await import('../src/lib/utils-build/config.js');
  return { config: resolveConfig({}), isBuild: false };
});
vi.mock('../src/server.js', () => ({
  deserializeRsc: vi.fn().mockResolvedValue(null),
  serializeRsc: vi.fn().mockResolvedValue(new Uint8Array([1])),
}));

type Runtime = Parameters<Parameters<typeof createServerEntryAdapter>[0]>[0];
const runtime = (
  handleRequest: Handlers['handleRequest'],
  handleBuild: Handlers['handleBuild'] = async () => {},
) => {
  let result!: Runtime;
  createServerEntryAdapter((args) => {
    result = args;
    return { fetch: async () => new Response(), build: async () => {} };
  })({ handleRequest, handleBuild });
  return result;
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test.each([
  { method: 'GET', headers: {}, status: 405 },
  { method: 'POST', headers: { origin: 'https://other.example' }, status: 403 },
])(
  'returns $status when action parsing rejects $method',
  async ({ method, headers, status }) => {
    const handle = vi.fn();
    const response = await runtime(handle).processRequest(
      new Request('https://app.example/RSC/F/actions/save.txt', {
        method,
        headers,
        ...(method === 'POST' ? { body: '[]' } : {}),
      }),
    );
    expect(response?.status).toBe(status);
    expect(handle).not.toHaveBeenCalled();
  },
);

test.each([
  { message: "server reference not found 'actions#save'", status: 404 },
  { message: "server reference not found 'actions'", status: 404 },
  { message: "[vite-rsc] invalid server reference 'actions'", status: 404 },
  { message: "server reference not found 'other'", status: 500 },
])(
  'returns $status when loading the server function throws "$message"',
  async ({ message, status }) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.loadServerAction.mockRejectedValueOnce(new Error(message));
    const response = await runtime(vi.fn()).processRequest(
      new Request('https://app.example/RSC/F/actions/save.txt', {
        method: 'POST',
        headers: { origin: 'https://app.example' },
        body: '[]',
      }),
    );
    expect(response?.status).toBe(status);
  },
);

test('returns an HTTP rejection without encoding it in Flight', async () => {
  const rejected = new Response('Bad Request', { status: 400 });
  const { processRequest } = runtime(async () => {
    throw rejected;
  });
  expect(await processRequest(new Request('https://app.example/page'))).toBe(
    rejected,
  );
});

test.each(['resolver', 'interceptor'] as const)(
  'falls back to HTTP 404 when the custom 404 cancels after an intent from the %s',
  async (origin) => {
    const resolve = vi.fn(async (pathname: string) => {
      if (pathname === '/404' || origin === 'resolver') {
        requestNotFound();
        cancelRender();
      }
      return null;
    });
    const router = unstable_defineRouter({
      resolve,
      getHas404: async () => true,
      unstable_interceptors:
        origin === 'interceptor'
          ? [
              async (next) => {
                requestNotFound();
                return next();
              },
            ]
          : [],
    });
    const response = await runtime(router.handleRequest).processRequest(
      new Request('https://app.example/account'),
    );

    expect(response?.status).toBe(404);
    expect(response?.headers.get('cache-control')).toBe('private, no-store');
    expect(await response?.text()).toContain('<h1>Not Found</h1>');
    expect(resolve.mock.calls.map(([pathname]) => pathname)).toEqual(
      origin === 'resolver' ? ['/account', '/404'] : ['/404'],
    );
  },
);

test.each(['cancellation', 'error'])(
  'does not replace an unhandled custom 404 %s with the generic fallback',
  async (failure) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const router = unstable_defineRouter({
      resolve: async (pathname) => {
        if (pathname === '/404') {
          if (failure === 'cancellation') {
            cancelRender();
          }
          throw new Error('custom 404 failed');
        }
        return null;
      },
      getHas404: async () => true,
      unstable_interceptors: [
        async (next) => {
          if (failure === 'error') {
            requestNotFound();
          }
          return next();
        },
      ],
    });
    const response = await runtime(router.handleRequest).processRequest(
      new Request('https://app.example/account'),
    );

    expect(response?.status).toBe(failure === 'cancellation' ? 204 : 500);
  },
);

test('marks runtime streams private before their bodies finish', async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
      controller.enqueue(new TextEncoder().encode('shell'));
    },
  });
  mocks.render.mockReturnValueOnce(stream);
  const { processRequest } = runtime(async (_input, utils) =>
    utils.renderRsc({}),
  );
  const response = await processRequest(
    new Request('https://app.example/RSC/page.txt'),
  );
  try {
    expect(response?.status).toBe(200);
    expect(response?.headers.get('cache-control')).toBe('private, no-store');
  } finally {
    controller.enqueue(new TextEncoder().encode('late result'));
    controller.close();
  }
  expect(await response?.text()).toBe('shelllate result');
});

test('varies a runtime stream by the client etags header', async () => {
  const { processRequest } = runtime(async (_input, utils) =>
    utils.renderRsc({}),
  );
  const response = await processRequest(
    new Request('https://app.example/RSC/page.txt'),
  );
  expect(response?.headers.get('vary')).toBe('X-Waku-Etags');
});

test('preserves an explicit response cache policy', async () => {
  const response = new Response('public content', {
    headers: { 'cache-control': 'public, max-age=60' },
  });
  const { processRequest } = runtime(async () => response);
  expect(
    await processRequest(new Request('https://app.example/RSC/page.txt')),
  ).toBe(response);
  expect(response.headers.get('cache-control')).toBe('public, max-age=60');
});

test('leaves a malformed payload URL unhandled', async () => {
  const finishDebugChannel = vi.fn();
  const registry = new Map([['debug', [vi.fn(), finishDebugChannel]]]);
  vi.stubGlobal('__WAKU_DEBUG_CHANNEL_REGISTRY__', registry);
  const handle = vi.fn();
  const response = await runtime(handle).processRequest(
    new Request('https://app.example/RSC/not-encoded', {
      headers: { [DEBUG_ID_HEADER]: 'debug' },
    }),
  );
  expect(response).toBeNull();
  expect(handle).not.toHaveBeenCalled();
  expect(registry.size).toBe(0);
  expect(finishDebugChannel).toHaveBeenCalledOnce();
});

test('leaves an unhandled / to the adapter', async () => {
  const { processRequest } = runtime(async () => null);
  expect(await processRequest(new Request('https://app.example/'))).toBeNull();
});

test('reports an ordinary handler failure as a generic 500', async () => {
  const error = new Error('private details');
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { processRequest } = runtime(async () => {
    throw error;
  });
  const response = await processRequest(
    new Request('https://app.example/page'),
  );
  expect(response?.status).toBe(500);
  expect(await response?.text()).toBe('Internal Server Error');
  expect(warning).toHaveBeenCalledOnce();
});

test('only cancellation has a framework-supplied Flight digest', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { processRequest } = runtime(async (_input, utils) => {
    return utils.renderRsc({});
  });
  await processRequest(new Request('https://app.example/RSC/widget.txt'));
  const options = mocks.render.mock.calls.at(-1)![1] as {
    onError: (error: unknown) => string | undefined;
  };
  try {
    cancelRender();
  } catch (error) {
    expect(options.onError(error)).toBe('WAKU_CANCEL_RENDER');
  }
  expect(log).not.toHaveBeenCalled();
  expect(
    options.onError(Object.assign(new Error('boom'), { digest: 'arbitrary' })),
  ).toBeUndefined();
  expect(log).toHaveBeenCalledOnce();
});

test.each([false, true])(
  'build collects only application errors (application failure: %s)',
  async (fail) => {
    const applicationError = new Error('application error');
    mocks.render.mockImplementationOnce((_data, options) => {
      const { onError } = options as {
        onError: (error: unknown) => string | undefined;
      };
      try {
        cancelRender();
      } catch (error) {
        expect(onError(error)).toBe('WAKU_CANCEL_RENDER');
      }
      expect(
        onError(
          Object.assign(new Error('Flight error'), {
            digest: 'WAKU_CANCEL_RENDER',
          }),
        ),
      ).toBe('WAKU_CANCEL_RENDER');
      if (fail) {
        expect(onError(applicationError)).toBeUndefined();
      }
      return new ReadableStream({ start: (controller) => controller.close() });
    });
    const { processBuild } = runtime(
      async () => null,
      async ({ renderRsc }) => {
        await renderRsc({});
      },
    );
    const build = processBuild({
      emitFile: vi.fn(),
      unstable_registerPrunableFile: vi.fn(),
    });
    if (fail) {
      await expect(build).rejects.toMatchObject({
        name: 'AggregateError',
        errors: [applicationError],
      });
    } else {
      await expect(build).resolves.toBeUndefined();
    }
  },
);

test.each(['generateFile', 'generateDefaultHtml'] as const)(
  'refuses a file name with a backslash in %s',
  async (utility) => {
    const emitFile = vi.fn();
    const { processBuild } = runtime(
      async () => null,
      async ({ generateFile, generateDefaultHtml }) => {
        const fileName = '..\\server\\index.js';
        await (utility === 'generateFile'
          ? generateFile(fileName, '')
          : generateDefaultHtml(fileName));
      },
    );
    await expect(
      processBuild({ emitFile, unstable_registerPrunableFile: vi.fn() }),
    ).rejects.toThrow('fileName must not have a backslash');
    expect(emitFile).not.toHaveBeenCalled();
  },
);

test.each(['http', 'rsc'] as const)(
  'Minimal handles a cancelled %s request without Router',
  async (type) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { processRequest } = runtime(async () => cancelRender());
    const response = await processRequest(
      new Request(
        type === 'http'
          ? 'https://app.example/page'
          : 'https://app.example/RSC/fragment.txt',
      ),
    );
    expect(response?.status).toBe(type === 'http' ? 204 : 200);
    if (type === 'rsc') {
      expect(response?.headers.get('cache-control')).toBe('private, no-store');
      expect(mocks.render.mock.calls.at(-1)![0]).toEqual({});
    }
    expect(warn).not.toHaveBeenCalled();
  },
);
