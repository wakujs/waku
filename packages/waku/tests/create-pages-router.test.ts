import type { ReactElement, ReactNode } from 'react';
import { runInNewContext } from 'node:vm';
import { assert, describe, expect, it, vi } from 'vitest';
import type { Unstable_HandleBuild as HandleBuild } from '../src/minimal/server.js';
import { createConfiguredRouter } from '../src/router/create-pages-utils/router.js';
import { createPages } from '../src/router/create-pages.js';
import {
  ROUTE_ID,
  encodeRequestedRoutePath,
} from '../src/router/isomorphic-utils/router-protocol.js';
import { serializeRsc } from '../src/server.js';

vi.mock('../src/server.js', () => ({
  deserializeRsc: async () => null,
  serializeRsc: vi.fn(async () => new Uint8Array([1])),
}));

describe('createPages router integration', () => {
  it('shares its immutable template cache across concrete routes', async () => {
    vi.mocked(serializeRsc).mockClear();
    const routeRenderer = vi.fn(() => null);
    const router = createConfiguredRouter({
      getConfigs: async () => [
        {
          type: 'route',
          pathSpec: [{ type: 'group', name: 'id' }],
          isStatic: false,
          rootElement: { isStatic: true, renderer: () => null },
          routeElement: { isStatic: true, renderer: routeRenderer },
          elements: {
            content: {
              isStatic: false,
              renderer: ({ routePath }) => routePath,
            },
          },
        },
      ],
    });
    const renderRsc = vi.fn(
      async () =>
        new ReadableStream({ start: (controller) => controller.close() }),
    );
    const utils = {
      renderRsc,
      renderHtml: vi.fn(),
      renderHtmlFallback: vi.fn(),
      loadBuildMetadata: vi.fn(),
    };
    for (const path of ['/one', '/two']) {
      await router.handleRequest(
        {
          type: 'rsc',
          rscPath: 'R' + path,
          rscParams: undefined,
          pathname: '/RSC/payload.txt',
          req: new Request('http://localhost/RSC/payload.txt'),
        },
        utils,
      );
    }
    expect(routeRenderer).toHaveBeenCalledTimes(1);
    expect(serializeRsc).toHaveBeenCalledTimes(2);
    expect(renderRsc).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: '/two' }),
      expect.anything(),
    );
  });

  it('matches a route or an api only by its normalized path', async () => {
    const routeRenderer = vi.fn(() => null);
    const apiHandler = vi.fn(async () => new Response('secret'));
    const router = createConfiguredRouter({
      getConfigs: async () => [
        {
          type: 'route',
          pathSpec: [
            { type: 'literal', name: 'users' },
            { type: 'group', name: 'id' },
          ],
          isStatic: false,
          rootElement: { isStatic: false, renderer: () => null },
          routeElement: { isStatic: false, renderer: routeRenderer },
          elements: {},
        },
        {
          type: 'api',
          pathSpec: [
            { type: 'literal', name: 'api' },
            { type: 'literal', name: 'secret' },
          ],
          isStatic: false,
          handler: apiHandler,
        },
      ],
    });
    const utils = {
      renderRsc: vi.fn(
        async () =>
          new ReadableStream({ start: (controller) => controller.close() }),
      ),
      renderHtml: vi.fn(),
      renderHtmlFallback: vi.fn(),
      loadBuildMetadata: vi.fn(),
    };
    const requestRoute = (rscPath: string) =>
      router.handleRequest(
        {
          type: 'rsc',
          rscPath,
          rscParams: undefined,
          pathname: '/RSC/payload.txt',
          req: new Request('http://localhost/RSC/payload.txt'),
        },
        utils,
      );
    const requestApi = (pathname: string) =>
      router.handleRequest(
        {
          type: 'http',
          pathname,
          req: new Request('http://localhost' + pathname),
        },
        utils,
      );

    for (const rscPath of [
      'R/users/123/',
      'R/users/123//',
      'R/users/123/index.html',
      'Rusers/123',
      'Rx/users/123',
    ]) {
      expect(await requestRoute(rscPath), rscPath).toBeNull();
    }
    expect(routeRenderer).not.toHaveBeenCalled();
    expect(await requestRoute('R/users/123')).not.toBeNull();
    expect(routeRenderer).toHaveBeenCalledOnce();

    for (const pathname of [
      '/api/secret///',
      '/api/secret/index.html/index.html',
    ]) {
      expect(await requestApi(pathname), pathname).toBeNull();
    }
    expect(apiHandler).not.toHaveBeenCalled();
    for (const pathname of ['/api/secret', '/api/secret/']) {
      expect(await requestApi(pathname), pathname).toBeInstanceOf(Response);
    }
    expect(apiHandler).toHaveBeenCalledTimes(2);
  });

  it('keeps API parameters separate across overlapping requests', async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const router = createConfiguredRouter({
      getConfigs: async () => [
        {
          type: 'api',
          pathSpec: [
            { type: 'literal', name: 'api' },
            { type: 'group', name: 'id', prefix: 'pre-' },
            { type: 'wildcard', name: 'rest' },
          ],
          isStatic: false,
          handler: async (_req, { params }) => {
            if (params.id === 'first') {
              entered.resolve();
              await release.promise;
            }
            return Response.json(params);
          },
        },
      ],
    });
    const utils = {
      renderRsc: vi.fn(),
      renderHtml: vi.fn(),
      renderHtmlFallback: vi.fn(),
      loadBuildMetadata: vi.fn(),
    };
    const request = (pathname: string) =>
      router.handleRequest(
        {
          type: 'http',
          pathname,
          req: new Request('http://localhost' + pathname),
        },
        utils,
      );
    const first = request('/api/pre-first/a/b');
    try {
      await entered.promise;
      const second = await request('/api/pre-second%2Fid/c');
      assert(second instanceof Response);
      expect(await second.json()).toEqual({
        id: 'second%2Fid',
        rest: ['c'],
      });
    } finally {
      release.resolve();
    }
    const response = await first;
    assert(response instanceof Response);
    expect(await response.json()).toEqual({
      id: 'first',
      rest: ['a', 'b'],
    });
  });

  it('answers not found for a document path that one normalization leaves unnormalized', async () => {
    const userRenderer = vi.fn(() => null);
    const createRoute = (
      pathSpec: { type: 'literal' | 'group'; name: string }[],
      renderer: () => null,
    ) => ({
      type: 'route' as const,
      pathSpec,
      isStatic: false,
      rootElement: { isStatic: false, renderer: () => null },
      routeElement: { isStatic: false, renderer },
      elements: {},
    });
    const router = createConfiguredRouter({
      getConfigs: async () => [
        createRoute(
          [
            { type: 'literal', name: 'users' },
            { type: 'group', name: 'id' },
          ],
          userRenderer,
        ),
        createRoute([{ type: 'literal', name: '404' }], () => null),
      ],
    });
    const utils = {
      renderRsc: vi.fn(
        async () =>
          new ReadableStream({ start: (controller) => controller.close() }),
      ),
      renderHtml: vi.fn(
        async (
          _elements: unknown,
          _html: unknown,
          options: { status?: number },
        ) => new Response('html', { status: options.status ?? 200 }),
      ),
      renderHtmlFallback: vi.fn(),
      loadBuildMetadata: vi.fn(),
    };
    const requestDocument = async (pathname: string) => {
      const response = await router.handleRequest(
        {
          type: 'http',
          pathname,
          req: new Request('http://localhost' + pathname),
        },
        utils,
      );
      return response instanceof Response ? response.status : response;
    };

    for (const pathname of [
      '/users/123',
      '/users/123/',
      '/users/123/index.html',
    ]) {
      expect(await requestDocument(pathname), pathname).toBe(200);
    }
    expect(userRenderer).toHaveBeenCalledTimes(3);
    for (const pathname of [
      '/users/123///',
      '/users/index.html/index.html',
      '/users/..%2f123',
    ]) {
      expect(await requestDocument(pathname), pathname).toBe(404);
    }
    expect(userRenderer).toHaveBeenCalledTimes(3);

    await router.handleRequest(
      {
        type: 'rsc',
        rscPath: 'R/users/123/',
        rscParams: undefined,
        pathname: '/RSC/payload.txt',
        req: new Request('http://localhost/RSC/payload.txt'),
      },
      utils,
    );
    expect(utils.renderRsc).toHaveBeenLastCalledWith(
      expect.objectContaining({ [ROUTE_ID]: ['/404', ''] }),
      expect.anything(),
    );
    expect(userRenderer).toHaveBeenCalledTimes(3);
  });

  it('does not match what the client requests for a path that is not a route path to a catch-all', async () => {
    const catchAllRenderer = vi.fn(() => null);
    const router = createConfiguredRouter({
      getConfigs: async () => [
        {
          type: 'route',
          pathSpec: [{ type: 'wildcard', name: 'all' }],
          isStatic: false,
          rootElement: { isStatic: false, renderer: () => null },
          routeElement: { isStatic: false, renderer: catchAllRenderer },
          elements: {},
        },
      ],
    });
    const utils = {
      renderRsc: vi.fn(
        async () =>
          new ReadableStream({ start: (controller) => controller.close() }),
      ),
      renderHtml: vi.fn(),
      renderHtmlFallback: vi.fn(),
      loadBuildMetadata: vi.fn(),
    };
    const requestRoute = (routePath: string) =>
      router.handleRequest(
        {
          type: 'rsc',
          rscPath: encodeRequestedRoutePath(routePath),
          rscParams: undefined,
          pathname: '/RSC/payload.txt',
          req: new Request('http://localhost/RSC/payload.txt'),
        },
        utils,
      );

    expect(await requestRoute('/exists/')).toBeNull();
    expect(await requestRoute('/exists/index.html')).toBeNull();
    expect(await requestRoute('/exists/..%2fother')).toBeNull();
    expect(catchAllRenderer).not.toHaveBeenCalled();
    expect(await requestRoute('/exists')).not.toBeNull();
    expect(catchAllRenderer).toHaveBeenCalledOnce();
  });

  it('keeps the request query out of a static element of a dynamic route', async () => {
    const staticRenderer = vi.fn(() => null);
    const dynamicRenderer = vi.fn(() => null);
    const router = createConfiguredRouter({
      getConfigs: async () => [
        {
          type: 'route',
          pathSpec: [{ type: 'literal', name: 'foo' }],
          isStatic: false,
          rootElement: { isStatic: false, renderer: dynamicRenderer },
          routeElement: { isStatic: true, renderer: () => null },
          elements: {
            'page:/foo': { isStatic: true, renderer: staticRenderer },
          },
        },
      ],
    });
    const utils = {
      renderRsc: vi.fn(
        async () =>
          new ReadableStream({ start: (controller) => controller.close() }),
      ),
      renderHtml: vi.fn(),
      renderHtmlFallback: vi.fn(),
      loadBuildMetadata: vi.fn(),
    };
    for (const query of ['x=first', 'x=second']) {
      await router.handleRequest(
        {
          type: 'rsc',
          rscPath: 'R/foo',
          rscParams: new URLSearchParams({ query }),
          pathname: '/RSC/payload.txt',
          req: new Request('http://localhost/RSC/payload.txt'),
        },
        utils,
      );
    }
    expect(staticRenderer.mock.calls).toEqual([
      [{ routePath: '/foo', query: undefined }],
    ]);
    expect(dynamicRenderer.mock.calls).toEqual([
      [{ routePath: '/foo', query: 'x=first' }],
      [{ routePath: '/foo', query: 'x=second' }],
    ]);
  });

  it('renders a static page under a dynamic root without the request query', async () => {
    vi.mocked(serializeRsc).mockClear();
    const Page = () => null;
    const Root = ({ children }: { children: ReactNode }) => children;
    const router = createPages(async ({ createPage, createRoot }) => [
      createRoot({ render: 'dynamic', component: Root }),
      createPage({ render: 'static', path: '/foo', component: Page }),
    ]);
    const utils = {
      renderRsc: vi.fn(
        async () =>
          new ReadableStream({ start: (controller) => controller.close() }),
      ),
      renderHtml: vi.fn(),
      renderHtmlFallback: vi.fn(),
      loadBuildMetadata: vi.fn(),
    };
    for (const query of ['x=first', 'x=second']) {
      await router.handleRequest(
        {
          type: 'rsc',
          rscPath: 'R/foo',
          rscParams: new URLSearchParams({ query }),
          pathname: '/RSC/payload.txt',
          req: new Request('http://localhost/RSC/payload.txt'),
        },
        utils,
      );
    }
    const serializedPages = vi
      .mocked(serializeRsc)
      .mock.calls.map(([element]) => element as ReactElement)
      .filter((element) => element?.type === Page);
    expect(serializedPages).toHaveLength(1);
    expect(serializedPages[0]!.props).toMatchObject({ path: '/foo' });
    expect(serializedPages[0]!.props).not.toHaveProperty('query');
  });

  it('prefetches static grouped routes and parenthesized slug params by public URL', async () => {
    const Page = () => null;
    const router = createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/(group)/posts/[slug]',
        staticPaths: ['x'],
        component: Page,
      }),
      createPage({
        render: 'static',
        path: '/items/[(id)]',
        staticPaths: ['y'],
        component: Page,
      }),
    ]);
    type BuildUtils = Parameters<HandleBuild>[0];
    const renderRsc = vi.fn<BuildUtils['renderRsc']>(
      async (elements, options) => {
        const route = elements[ROUTE_ID];
        if (Array.isArray(route) && typeof route[0] === 'string') {
          options?.unstable_clientModuleCallback?.([`mod:${route[0]}`]);
        }
        return new ReadableStream({
          start: (controller) => controller.close(),
        });
      },
    );
    const renderHtml = vi.fn<BuildUtils['renderHtml']>(
      async () => new Response('html'),
    );
    await router.handleBuild({
      renderRsc,
      renderHtml,
      rscPathToFileName: (path) => path,
      generateFile: vi.fn(),
      generateDefaultHtml: vi.fn(),
      saveBuildMetadata: vi.fn(),
      unstable_registerPrunableFile: vi.fn(),
    });
    const script = renderHtml.mock.calls[0]?.[2]?.unstable_extraScriptContent;
    assert(script);
    const sandbox: {
      __WAKU_ROUTER_PREFETCH__?: (
        path: string,
        callback: (id: string) => void,
      ) => void;
    } = {};
    runInNewContext(script, sandbox);
    const prefetch = (path: string) => {
      const modules: string[] = [];
      sandbox.__WAKU_ROUTER_PREFETCH__?.(path, (id) => modules.push(id));
      return modules;
    };
    expect(prefetch('/posts/other')).toEqual(['mod:/posts/x']);
    expect(prefetch('/(group)/posts/other')).toEqual([]);
    expect(prefetch('/items/z')).toEqual(['mod:/items/y']);
    expect(prefetch('/items')).toEqual([]);
  });
});
