import { readFile } from 'node:fs/promises';
import { Link, Slice } from 'waku';
import adapter from 'waku/adapters/default';
import { unstable_cancelRender as cancelRender } from 'waku/minimal/server';
import type { PathsForPages } from 'waku/router';
import {
  createPages,
  requestNotFound,
  requestRedirect,
} from 'waku/router/server';
import { DeeplyNestedLayout } from './components/deeply-nested-layout.js';
import DynamicLayout from './components/dynamic-layout.js';
import ErrorPage from './components/error-page.js';
import FooPage from './components/foo-page.js';
import HomeLayout from './components/home-layout.js';
import HomePage from './components/home-page.js';
import {
  LongSuspenseLayout,
  SlowComponent,
  StaticLongSuspenseLayout,
} from './components/long-suspense-layout.js';
import NestedBazPage from './components/nested-baz-page.js';
import NestedLayout from './components/nested-layout.js';
import NoSsrDynamic from './components/no-ssr-dynamic.js';
import NoSsr from './components/no-ssr.js';
import { OptimisticActionPage } from './components/optimistic-action-page.js';
import RedirectToSearchPage from './components/redirect-to-search-page.js';
import { RerenderActionPage } from './components/rerender-action-page.js';
import {
  createRerenderOrderLayout,
  createRerenderOrderPage,
} from './components/rerender-order.js';
import SearchPage from './components/search-page.js';
import { Slice001 } from './components/slice001.js';
import { Slice002 } from './components/slice002.js';
import { Slice003 } from './components/slice003.js';
import { itemRoute } from './lib/routes.js';
import { demoSearchCodec } from './lib/search.js';

const renderLayoutProps = (title: string, testIdPrefix: string, props: any) => (
  <div>
    <h2>{title}</h2>
    <p data-testid={`${testIdPrefix}-keys`}>
      {Object.keys(props.params).sort().join(',') || 'none'}
    </p>
    <p data-testid={`${testIdPrefix}-bbb`}>{props.params.bbb ?? 'missing'}</p>
    <p data-testid={`${testIdPrefix}-ddd`}>{props.params.ddd ?? 'missing'}</p>
    <p data-testid={`${testIdPrefix}-fff`}>{props.params.fff ?? 'missing'}</p>
    <p data-testid={`${testIdPrefix}-lang`}>{props.params.lang ?? 'missing'}</p>
    <p data-testid={`${testIdPrefix}-section`}>
      {props.params.section ?? 'missing'}
    </p>
    <p data-testid={`${testIdPrefix}-slug`}>{props.params.slug ?? 'missing'}</p>
    {props.children}
  </div>
);

const pages: ReturnType<typeof createPages> = createPages(
  async ({ createPage, createLayout, createApi, createSlice }) => [
    createLayout({
      render: 'static',
      path: '/',
      component: HomeLayout,
    }),

    createPage({
      render: 'static',
      path: '/',
      component: HomePage,
    }),

    createPage({
      render: 'static',
      path: '/foo',
      component: FooPage,
    }),

    createPage({
      render: 'dynamic',
      path: '/search',
      component: SearchPage,
      unstable_searchCodec: demoSearchCodec,
    }),

    createPage({
      render: 'dynamic',
      path: '/redirect-to-search',
      component: RedirectToSearchPage,
    }),

    createPage({
      render: 'dynamic',
      path: '/items/[id]',
      component: () => <p>Item</p>,
      unstable_searchCodec: demoSearchCodec,
    }),

    createPage({
      render: 'dynamic',
      path: '/redirect-to-item',
      component: () => {
        requestRedirect(
          itemRoute({
            params: { id: '7' },
            search: { q: 'hi', page: 2 },
          }),
        );
        return cancelRender();
      },
    }),

    createPage({
      render: 'dynamic',
      path: '/nested/baz',
      component: NestedBazPage,
    }),

    createLayout({
      render: 'static',
      path: '/nested',
      component: NestedLayout,
    }),

    createPage({
      render: 'static',
      path: '/nested/[id]',
      staticPaths: ['foo', 'bar'],
      component: ({ params: { id } }) => (
        <>
          <h2>Nested</h2>
          <h3>Static: {id}</h3>
        </>
      ),
    }),

    createPage({
      render: 'dynamic',
      path: '/wild/[...id]',
      component: ({ params: { id } }) => (
        <>
          <h2>Wildcard</h2>
          <h3>Slug: {id.join('/')}</h3>
        </>
      ),
    }),

    createLayout({
      render: 'static',
      path: '/nested/[id]',
      component: DeeplyNestedLayout,
    }),

    createPage({
      render: 'dynamic',
      path: '/nested/[id]',
      component: ({ params: { id } }) => (
        <>
          <h2>Nested</h2>
          <h3>Dynamic: {id}</h3>
        </>
      ),
    }),

    createPage({
      render: 'dynamic',
      path: '/error',
      component: ErrorPage,
    }),

    createLayout({
      render: 'static',
      path: '/long-suspense',
      component: LongSuspenseLayout,
    }),

    createPage({
      render: 'dynamic',
      path: '/long-suspense/1',
      component: () => (
        <SlowComponent>
          <h3>Long Suspense Page 1</h3>
        </SlowComponent>
      ),
    }),

    createPage({
      render: 'dynamic',
      path: '/long-suspense/2',
      component: () => (
        <SlowComponent>
          <h3>Long Suspense Page 2</h3>
        </SlowComponent>
      ),
    }),

    createPage({
      render: 'dynamic',
      path: '/long-suspense/3',
      component: () => (
        <SlowComponent>
          <h3>Long Suspense Page 3</h3>
        </SlowComponent>
      ),
    }),

    createLayout({
      render: 'static',
      path: '/static-long-suspense',
      component: StaticLongSuspenseLayout,
    }),

    createPage({
      render: 'static',
      path: '/static-long-suspense/4',
      component: () => (
        <SlowComponent>
          <h3>Long Suspense Page 4</h3>
        </SlowComponent>
      ),
    }),

    createPage({
      render: 'static',
      path: '/static-long-suspense/5',
      component: () => (
        <SlowComponent>
          <h3>Long Suspense Page 5</h3>
        </SlowComponent>
      ),
    }),

    createPage({
      render: 'static',
      path: '/static-long-suspense/6',
      component: () => (
        <SlowComponent>
          <h3>Long Suspense Page 6</h3>
        </SlowComponent>
      ),
    }),

    createPage({
      render: 'dynamic',
      path: '/any/[...all]',
      component: ({ params: { all } }) => <h2>Catch-all: {all.join('/')}</h2>,
    }),

    // Custom Not Found page
    createPage({
      render: 'static',
      path: '/404',
      component: () => <h2>Not Found</h2>,
    }),

    createApi({
      path: '/api/hi.txt',
      render: 'static',
      method: 'GET',
      handler: async () => {
        const hiTxt = await readFile('./private/hi.txt', 'utf-8');
        return new Response(hiTxt);
      },
    }),

    createApi({
      path: '/api/hi',
      render: 'dynamic',
      handlers: {
        GET: async () => {
          return new Response('hello world!');
        },
        POST: async (req) => {
          const body = await req.text();
          return new Response(`POST to hello world! ${body}`);
        },
      },
    }),

    createApi({
      path: '/api/url',
      render: 'dynamic',
      handlers: {
        GET: async (req) => {
          return new Response('url ' + req.url);
        },
      },
    }),

    createApi({
      path: '/api/empty',
      render: 'static',
      method: 'GET',
      handler: async () => {
        return new Response(null);
      },
    }),

    createApi({
      // Returns `Date.now()` at handler-evaluation time. Used by an
      // e2e test to detect whether the static API was pre-generated at
      // build (response < test's `curr`) or rendered live at runtime
      // (response > `curr`).
      path: '/api/cache-time',
      render: 'static',
      method: 'GET',
      handler: async () => {
        return new Response(String(Date.now()));
      },
    }),

    createApi({
      path: '/api/static-paths/[name]',
      render: 'static',
      method: 'GET',
      staticPaths: ['foo', 'bar.json'],
      handler: async (request) => {
        const url = new URL(request.url);
        const name = url.pathname.split('/').pop()!;
        return Response.json({ name });
      },
    }),

    createApi({
      path: '/api/form-data',
      render: 'dynamic',
      handlers: {
        POST: async (req) => {
          const formData = await req.formData();
          const keys = [...formData.keys()];
          const testString = formData.get('test-string');
          const testFile = formData.get('test-file') as File;
          return Response.json({
            keys,
            testString,
            testFile: {
              name: testFile.name,
              data: await testFile.text(),
            },
          });
        },
      },
    }),

    createApi({
      path: '/api/echo/[id]',
      render: 'dynamic',
      handlers: {
        GET: async (_req, apiContext) => {
          return Response.json({ params: apiContext.params });
        },
      },
    }),

    createApi({
      path: '/api/echo/[category]/[...rest]',
      render: 'dynamic',
      handlers: {
        GET: async (_req, apiContext) => {
          return Response.json({ params: apiContext.params });
        },
      },
    }),

    createApi({
      path: '/api/static-wildcard/[...slugs]',
      render: 'static',
      method: 'GET',
      staticPaths: [['a', 'b'], ['c']],
      handler: async (_req, ctx) => {
        return Response.json({ params: (ctx as any).params });
      },
    }),

    createPage({
      render: 'static',
      path: '/exact/[slug]/[...wild]',
      exactPath: true,
      component: () => <h1>EXACTLY!!</h1>,
    }),

    createPage({
      render: 'static',
      path: '/(group)/test',
      component: () => <h1>Group Page</h1>,
    }),

    // Should not show for /(group)/test
    createLayout({
      render: 'static',
      path: '/test',
      component: ({ children }) => (
        <div>
          <h2>/test Layout</h2>
          {children}
        </div>
      ),
    }),

    createLayout({
      render: 'static',
      path: '/(group)',
      component: ({ children }) => (
        <div>
          <h2>/(group) Layout</h2>
          {children}
        </div>
      ),
    }),

    createLayout({
      render: 'dynamic',
      path: '/dynamic',
      component: DynamicLayout,
    }),

    createPage({
      render: 'dynamic',
      path: '/dynamic',
      component: () => <h1>Dynamic Page</h1>,
    }),

    createPage({
      render: 'dynamic',
      path: '/rerender-action',
      component: RerenderActionPage,
    }),

    createPage({
      render: 'dynamic',
      path: '/optimistic-action',
      component: OptimisticActionPage,
    }),

    // wakujs/waku#2288: the layout slot streams before the page slot
    createLayout({
      render: 'dynamic',
      path: '/rerender-layout-first',
      component: createRerenderOrderLayout(0),
    }),
    createPage({
      render: 'dynamic',
      path: '/rerender-layout-first',
      component: createRerenderOrderPage('layout-first', 30),
    }),
    // control: the page slot streams before the layout slot
    createLayout({
      render: 'dynamic',
      path: '/rerender-page-first',
      component: createRerenderOrderLayout(400),
    }),
    createPage({
      render: 'dynamic',
      path: '/rerender-page-first',
      component: createRerenderOrderPage('page-first', 30),
    }),

    createLayout({
      render: 'dynamic',
      path: '/layout-props/dynamic/[lang]',
      component: ((props: any) =>
        renderLayoutProps(
          'Dynamic Parent Layout',
          'dynamic-layout-props',
          props,
        )) as any,
    }),

    createPage({
      render: 'dynamic',
      path: '/layout-props/dynamic/[lang]/[slug]',
      component: ({ params: { slug } }) => (
        <h1>Dynamic Layout Props Page {slug}</h1>
      ),
    }),

    createLayout({
      render: 'dynamic',
      path: '/layout-props/dynamic-complex/aaa/[bbb]/ccc/[ddd]',
      component: ((props: any) =>
        renderLayoutProps(
          'Dynamic Complex Layout',
          'dynamic-complex-layout-props',
          props,
        )) as any,
    }),

    createPage({
      render: 'dynamic',
      path: '/layout-props/dynamic-complex/aaa/[bbb]/ccc/[ddd]/eee/[fff]',
      component: ({ params: { fff } }) => (
        <h1>Dynamic Complex Layout Props Page {fff}</h1>
      ),
    }),

    createLayout({
      render: 'static',
      path: '/layout-props/static/[lang]',
      component: ((props: any) =>
        renderLayoutProps(
          'Static Parent Layout',
          'static-layout-props',
          props,
        )) as any,
    }),

    createPage({
      render: 'static',
      path: '/layout-props/static/[lang]/[slug]',
      staticPaths: [
        ['en', 'post-1'],
        ['fr', 'post-2'],
      ] as const,
      component: ({ params: { slug } }) => (
        <h1>Static Layout Props Page {slug}</h1>
      ),
    }),

    createLayout({
      render: 'static',
      path: '/(group)/layout-props/static-grouped/[lang]/[section]',
      component: ((props: any) =>
        renderLayoutProps(
          'Static Grouped Layout',
          'static-grouped-layout-props',
          props,
        )) as any,
    }),

    createPage({
      render: 'static',
      path: '/(group)/layout-props/static-grouped/[lang]/[section]/[slug]',
      staticPaths: [
        ['en', 'docs', 'post-1'],
        ['fr', 'blog', 'post-2'],
      ] as const,
      component: ({ params: { slug } }) => (
        <h1>Static Grouped Layout Props Page {slug}</h1>
      ),
    }),

    createLayout({
      render: 'dynamic',
      path: '/(dynamic)',
      component: ({ children }) => (
        <div>
          <h2>Dynamic Layout {new Date().toISOString()}</h2>
          {children}
        </div>
      ),
    }),
    createLayout({
      render: 'static',
      path: '/(dynamic)/(static)',
      component: ({ children }) => (
        <div>
          <h2>Static Layout {new Date().toISOString()}</h2>
          {children}
        </div>
      ),
    }),
    createPage({
      render: 'static',
      path: '/(dynamic)/(static)/nested-layouts',
      component: () => <h1>Nested Layouts page</h1>,
    }),

    createPage({
      render: 'static',
      path: '/no-ssr',
      component: NoSsr,
      unstable_noSsr: true,
    }),

    createPage({
      render: 'dynamic',
      path: '/no-ssr-dynamic',
      component: NoSsrDynamic,
      unstable_noSsr: true,
    }),

    createPage({
      render: 'dynamic',
      path: '/no-ssr-server-only',
      component: () => <h2>No SSR Server Only</h2>,
      unstable_noSsr: true,
    }),

    createPage({
      render: 'dynamic',
      path: '/no-ssr-not-found',
      component: () => {
        requestNotFound();
        return cancelRender();
      },
      unstable_noSsr: true,
    }),

    createPage({
      render: 'dynamic',
      path: '/no-ssr-slug/[id]',
      component: ({ params: { id } }) => <h2>No SSR Slug {id}</h2>,
      unstable_noSsr: true,
    }),

    createPage({
      render: 'dynamic',
      path: '/slices',
      slices: ['slice001', 'slice002'],
      component: () => (
        <>
          <h2>Slices</h2>
          <Slice id="slice001" />
          <Slice id="slice002" />
          <Slice
            id="slice003"
            lazy
            fallback={<p data-testid="slice003-loading">Loading...</p>}
          />
        </>
      ),
    }),

    createPage({
      render: 'static',
      path: '/static-slices',
      component: () => (
        <>
          <h2>Slices</h2>
          <Slice
            id="slice001"
            lazy
            fallback={<p data-testid="slice001-loading">Loading...</p>}
          />
        </>
      ),
    }),

    createSlice({
      render: 'static',
      component: Slice001,
      id: 'slice001',
    }),

    createPage({
      render: 'static',
      path: '/docs/[version]/read',
      staticPaths: ['v1.0.0', 'v2.1.5', 'Mr.-Mime', 'caf\u00e9 au lait'],
      component: ({ params: { version } }) => (
        <>
          <h2>Docs</h2>
          <h3>Version: {version}</h3>
          <Link to={'/docs/caf\u00e9 au lait/read'}>{'Caf\u00e9 au lait'}</Link>
        </>
      ),
    }),

    createSlice({
      render: 'dynamic',
      component: Slice002,
      id: 'slice002',
    }),

    createSlice({
      render: 'dynamic',
      component: Slice003,
      id: 'slice003',
    }),
  ],
);

declare module 'waku/router' {
  interface RouteConfig {
    paths: PathsForPages<typeof pages>;
  }
}

export default adapter(pages);
