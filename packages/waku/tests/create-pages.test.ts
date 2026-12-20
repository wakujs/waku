import type { PropsWithChildren, ReactElement, ReactNode } from 'react';
import { expectType } from 'ts-expect';
import type { TypeEqual } from 'ts-expect';
import { assert, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockedFunction } from 'vitest';
import { Children_UNSTABLE as Children } from '../src/minimal/client.js';
import type { PageProps, PathsForPages } from '../src/router/base-types.js';
import type { GetSlugs } from '../src/router/create-pages-utils/inferred-path-types.js';
import { createConfiguredRouter } from '../src/router/create-pages-utils/router.js';
import {
  createPages,
  getPathMappingWithoutGroupsForTest,
} from '../src/router/create-pages.js';
import type {
  CreateApi,
  CreateLayout,
  CreatePage,
  CreateSlice,
  HasSlugInPathForTest,
  HasWildcardInPathForTest,
  IsValidPathInSlugPathForTest,
  PathWithSlugForTest,
  PathWithWildcardForTest,
  PathWithoutSlug,
  StaticSlugRoutePathsTupleForTest,
} from '../src/router/create-pages.js';
import { parsePathWithSlug } from '../src/router/isomorphic-utils/path-spec.js';

type CreatePagesFns = Parameters<Parameters<typeof createPages>[0]>[0];

function Fake() {
  return null;
}
const complexTestRouter = (fn: typeof createPages, component = Fake) => {
  return fn(async ({ createPage }) => {
    // Dynamic pages
    const dynamicNoSlug = createPage({
      render: 'dynamic',
      path: '/client/dynamic',
      component,
    });
    const dynamicOneSlugPage = createPage({
      render: 'dynamic',
      path: '/server/one/[echo]',
      component,
    });
    const dynamicTwoSlugPage = createPage({
      render: 'dynamic',
      path: '/server/two/[echo]/[echo2]',
      component,
    });
    const dynamicWildcardPage = createPage({
      render: 'dynamic',
      path: '/server/wild/[...wild]',
      component,
    });
    const dynamicSlugAndWildcardPage = createPage({
      render: 'dynamic',
      path: '/server/oneAndWild/[slug]/[...wild]',
      component,
    });

    // Static pages
    const staticNoSlug = createPage({
      render: 'static',
      path: '/client/static',
      component,
    });
    const staticOneSlugPage = createPage({
      render: 'static',
      path: '/server/static/[echo]',
      staticPaths: ['static-echo', 'static-echo-2'] as const,
      component,
    });
    const staticTwoSlugPage = createPage({
      render: 'static',
      path: '/server/static/[echo]/[echo2]',
      staticPaths: [
        ['static-echo', 'static-echo-2'],
        ['hello', 'hello-2'],
      ] as const,
      component,
    });
    const staticWildcardPage = createPage({
      render: 'static',
      path: '/static/wild/[...wild]',
      staticPaths: [
        ['bar'],
        ['hello', 'hello-2'],
        ['foo', 'foo-2', 'foo-3'],
      ] as const,
      component,
    });

    return [
      dynamicNoSlug,
      dynamicOneSlugPage,
      dynamicTwoSlugPage,
      dynamicWildcardPage,
      dynamicSlugAndWildcardPage,

      staticNoSlug,
      staticOneSlugPage,
      staticTwoSlugPage,
      staticWildcardPage,
    ];
  });
};

describe('type tests', () => {
  it('PathWithoutSlug', () => {
    expectType<PathWithoutSlug<'/test'>>('/test');
    expectType<PathWithoutSlug<'/test/a'>>('/test/a');
    // @ts-expect-error: PathWithoutSlug does not allow slugs - surprise!
    expectType<PathWithoutSlug<'/test/[slug]'>>('/test/[slug]');
    // @ts-expect-error: PathWithoutSlug does not allow prefixed slugs either
    expectType<PathWithoutSlug<'/@[username]'>>('/@[username]');
  });
  it('PathWithSlug', () => {
    expectType<PathWithSlugForTest<'/test/[slug]', 'slug'>>('/test/[slug]');
    expectType<PathWithSlugForTest<'/test/[a]/[b]', 'a'>>('/test/[a]/[b]');
    expectType<PathWithSlugForTest<'/test/[a]/[b]', 'b'>>('/test/[a]/[b]');
    // @ts-expect-error: PathWithSlug fails if the path does not match.
    expectType<PathWithSlugForTest<'/test/[a]', 'a'>>('/test/[a]/[b]');
    // @ts-expect-error: PathWithSlug fails if the slug-id is not in the path.
    expectType<PathWithSlugForTest<'/test/[a]/[b]', 'c'>>('/test/[a]/[b]');
    // Prefixed slugs
    expectType<PathWithSlugForTest<'/@[username]', 'username'>>('/@[username]');
    expectType<PathWithSlugForTest<'/u-[id]', 'id'>>('/u-[id]');
    expectType<PathWithSlugForTest<'/users/@[username]/posts', 'username'>>(
      '/users/@[username]/posts',
    );
  });
  it('PathWithWildcard', () => {
    expectType<PathWithWildcardForTest<'/test/[...path]', never, 'path'>>(
      '/test/[...path]',
    );
    expectType<
      PathWithWildcardForTest<'/test/[slug]/[...path]', 'slug', 'path'>
    >('/test/[slug]/[...path]');
    expectType<
      PathWithWildcardForTest<'/test/[slug]/[...path]', 'slug', 'path'>
    >(
      // @ts-expect-error: PathWithWildcard fails if the path does not match.
      '/test/[a]/[...path]',
    );
  });
  it('HasSlugInPath', () => {
    expectType<HasSlugInPathForTest<'/test/[a]/[b]', 'a'>>(true);
    expectType<HasSlugInPathForTest<'/test/[a]/[b]', 'b'>>(true);
    expectType<HasSlugInPathForTest<'/test/[a]/[b]', 'c'>>(false);
    expectType<HasSlugInPathForTest<'/test/[a]/[b]', 'd'>>(false);
    // Prefixed slugs
    expectType<HasSlugInPathForTest<'/@[username]', 'username'>>(true);
    expectType<HasSlugInPathForTest<'/@[username]', 'other'>>(false);
    expectType<HasSlugInPathForTest<'/u-[id]', 'id'>>(true);
    expectType<HasSlugInPathForTest<'/test/pre-[id]-suf', 'id'>>(true);
    expectType<HasSlugInPathForTest<'/users/@[username]/posts', 'username'>>(
      true,
    );
  });
  it('IsValidPathInSlugPath', () => {
    expectType<IsValidPathInSlugPathForTest<'/test/[a]/[b]'>>(true);
    expectType<IsValidPathInSlugPathForTest<'/test/[a]/[b]'>>(true);
    expectType<IsValidPathInSlugPathForTest<'/test'>>(true);

    expectType<IsValidPathInSlugPathForTest<'foobar'>>(false);
    expectType<IsValidPathInSlugPathForTest<'/'>>(false);
  });
  it('HasWildcardInPath', () => {
    expectType<HasWildcardInPathForTest<'/test/[...path]'>>(true);
    expectType<HasWildcardInPathForTest<'/test/[a]/[...path]'>>(true);
    expectType<HasWildcardInPathForTest<'/test/[a]/[b]/[...path]'>>(true);

    expectType<HasWildcardInPathForTest<'/test/[a]/[b]'>>(false);
    expectType<HasWildcardInPathForTest<'/test'>>(false);
    expectType<HasWildcardInPathForTest<'/'>>(false);
  });
  it('GetSlugs', () => {
    expectType<GetSlugs<'/test/[a]/[b]'>>(['a', 'b']);
    expectType<GetSlugs<'/test/[a]/[b]'>>(['a', 'b']);
    expectType<GetSlugs<'/test/[a]/[b]/[c]'>>(['a', 'b', 'c']);
    expectType<GetSlugs<'/test/[a]/[b]/[c]/[d]'>>(['a', 'b', 'c', 'd']);
    // Prefixed slugs
    expectType<GetSlugs<'/@[username]'>>(['username']);
    expectType<GetSlugs<'/u-[id]'>>(['id']);
    expectType<GetSlugs<'/pre-[id]-suf'>>(['id']);
    expectType<GetSlugs<'/users/@[username]/posts'>>(['username']);
  });
  it('StaticSlugRoutePathsTuple', () => {
    expectType<StaticSlugRoutePathsTupleForTest<'/test/[a]/[b]'>>(['a', 'b']);
    expectType<StaticSlugRoutePathsTupleForTest<'/test/[a]/[b]/[c]'>>([
      'foo',
      'bar',
      'buzz',
    ]);
    // @ts-expect-error: Too many slugs
    expectType<StaticSlugRoutePathsTupleForTest<'/test/[a]/[b]/[c]'>>([
      'foo',
      'bar',
      'buzz',
      'baz',
    ]);
  });

  describe('createPage', () => {
    it('static', () => {
      const createPage: CreatePage = vi.fn();
      // @ts-expect-error: render is not valid
      createPage({ render: 'foo' });
      // @ts-expect-error: path is required
      createPage({ render: 'static' });
      // @ts-expect-error: path is invalid
      createPage({ render: 'static', path: 'bar' });
      // @ts-expect-error: component is missing
      createPage({ render: 'static', path: '/' });
      // @ts-expect-error: component is not a function
      createPage({ render: 'static', path: '/', component: 123 });
      // @ts-expect-error: missing static paths
      createPage({ render: 'static', path: '/[a]', component: () => 'Hello' });

      createPage({
        render: 'static',
        path: '/test/[a]/[b]',
        // @ts-expect-error: static paths do not match the slug pattern
        staticPaths: ['c'],
        component: () => 'Hello',
      });

      // good
      createPage({
        render: 'static',
        path: '/test/[a]',
        staticPaths: ['x', 'y', 'z'],
        component: () => 'Hello',
      });
      createPage({
        render: 'static',
        path: '/test/[a]/[b]',
        staticPaths: [
          ['a', 'b'],
          ['c', 'd'],
        ],
        component: () => 'Hello',
      });
      createPage({
        render: 'static',
        path: '/test/[...wild]',
        staticPaths: ['c', 'd', 'e'],
        component: () => 'Hello',
      });
    });
    it('dynamic', () => {
      const createPage: CreatePage = vi.fn();
      // @ts-expect-error: render is not valid
      createPage({ render: 'foo' });
      // @ts-expect-error: path is required
      createPage({ render: 'dynamic' });
      // @ts-expect-error: path is invalid
      createPage({ render: 'dynamic', path: 'bar' });
      // @ts-expect-error: component is missing
      createPage({ render: 'dynamic', path: '/' });
      // @ts-expect-error: component is not a function
      createPage({ render: 'dynamic', path: '/', component: 123 });

      // good
      createPage({ render: 'dynamic', path: '/[a]', component: () => 'Hello' });
      // good - prefixed slugs
      createPage({
        render: 'dynamic',
        path: '/@[username]',
        component: () => 'Hello',
      });
      createPage({
        render: 'dynamic',
        path: '/u-[id]',
        component: () => 'Hello',
      });
    });
    it('exact path props', () => {
      const createPage: CreatePage = vi.fn();
      createPage({
        render: 'dynamic',
        path: '/blog/[slug]',
        component: (props) => {
          expectType<TypeEqual<typeof props.params.slug, string>>(true);
          return props.params.slug;
        },
      });
      createPage({
        render: 'static',
        path: '/exact/[slug]',
        exactPath: true,
        // @ts-expect-error: an exact path has no params
        component: ({ params: { slug } }) => slug,
      });
      createPage({
        render: 'dynamic',
        path: '/exact/[...rest]',
        exactPath: true,
        component: () => null,
        // @ts-expect-error: an exact path has no params
        unstable_getEtag: async ({ params: { rest } }) => rest.join(),
      });
      createPage({
        render: 'dynamic',
        path: '/blog/[slug]',
        exactPath: Math.random() < 0.5,
        // @ts-expect-error: the path may be exact
        component: ({ params: { slug } }) => slug,
      });
    });
    it('query props', () => {
      const createPage: CreatePage = vi.fn();
      createPage({
        render: 'dynamic',
        path: '/search',
        component: ({ query }) => query.trim(),
        unstable_getEtag: async ({ query }) => query.trim(),
      });
      createPage({
        render: 'static',
        path: '/about',
        // @ts-expect-error: a static page gets no query
        component: ({ query }) => query,
      });
    });
  });
  describe('createLayout', () => {
    it('static', () => {
      const createLayout: CreateLayout = vi.fn();
      // @ts-expect-error: render is not valid
      createLayout({ render: 'foo' });
      // @ts-expect-error: path is invalid
      createLayout({ render: 'static', path: 'bar' });
      // @ts-expect-error: component is missing
      createLayout({ render: 'static' });
      // @ts-expect-error: component is not a function
      createLayout({ render: 'static', component: 123 });

      // good
      createLayout({ render: 'static', path: '/', component: () => 'Hello' });
    });
    it('static with params', () => {
      const createLayout: CreateLayout = vi.fn();
      createLayout({
        render: 'static',
        path: '/[lang]',
        component: (props) => {
          expectType<TypeEqual<typeof props.params.lang, string | undefined>>(
            true,
          );
          return props.children;
        },
      });
      createLayout({
        render: 'static',
        path: '/[lang]',
        staticPaths: ['en'],
        component: (props) => {
          expectType<TypeEqual<typeof props.params.lang, string>>(true);
          return props.children;
        },
      });
      createLayout({
        render: 'static',
        path: '/[lang]',
        staticPaths: Math.random() < 0.5 ? ['en'] : undefined,
        component: (props) => {
          expectType<TypeEqual<typeof props.params.lang, string | undefined>>(
            true,
          );
          return props.children;
        },
      });
      // @ts-expect-error: lang is undefined where dynamic pages share the layout
      createLayout({
        render: 'static',
        path: '/[lang]',
        component: (_props: {
          params: { lang: string };
          children: ReactNode;
        }) => null,
      });
    });
    it('dynamic', () => {
      const createLayout: CreateLayout = vi.fn();
      // @ts-expect-error: path is invalid
      createLayout({ render: 'dynamic', path: 'bar' });
      // @ts-expect-error: component is missing
      createLayout({ render: 'dynamic' });
      // @ts-expect-error: component is not a function
      createLayout({ render: 'static', component: 123 });

      // good
      createLayout({ render: 'dynamic', path: '/', component: () => 'Hello' });
    });
  });
  describe('createSlice', () => {
    it('static', () => {
      const createSlice: CreateSlice = vi.fn();
      // @ts-expect-error: render is not valid
      createSlice({ render: 'foo' });
      // @ts-expect-error: path is invalid
      createSlice({ render: 'static', path: 'bar' });
      // @ts-expect-error: component is missing
      createSlice({ render: 'static' });
      // @ts-expect-error: component is not a function
      createSlice({ render: 'static', component: 123 });
      // @ts-expect-error: id is missing
      createSlice({ render: 'static', paths: ['/'] });
      // @ts-expect-error: id is not a string
      createSlice({ render: 'static', paths: ['/'], id: 123 });
      // good
      createSlice({ render: 'static', component: () => null, id: 'slice001' });
    });
    it('static with slug', () => {
      const createSlice: CreateSlice = vi.fn();
      // @ts-expect-error: staticPaths is required for static slug slice
      createSlice({
        render: 'static',
        component: () => null,
        id: 'dynamic/[id]',
      });
      // good
      createSlice({
        render: 'static',
        component: () => null,
        id: 'dynamic/[id]',
        staticPaths: ['foo', 'bar'],
      });
    });
    it('dynamic', () => {
      const createSlice: CreateSlice = vi.fn();
      // @ts-expect-error: path is invalid
      createSlice({ render: 'dynamic', path: 'bar' });
      // @ts-expect-error: component is missing
      createSlice({ render: 'dynamic' });
      // @ts-expect-error: component is not a function
      createSlice({ render: 'static', component: 123 });
      // @ts-expect-error: id is missing
      createSlice({ render: 'static', paths: ['/'] });
      // @ts-expect-error: id is not a string
      createSlice({ render: 'static', paths: ['/'], id: 123 });
      // good
      createSlice({ render: 'static', component: () => null, id: 'slice001' });
    });
    it('params from the id', () => {
      const createSlice: CreateSlice = vi.fn();
      createSlice({
        render: 'dynamic',
        id: 'items/[category]/[...rest]',
        component: ({ params }) => {
          expectType<
            TypeEqual<typeof params, { category: string; rest: string[] }>
          >(true);
          return params.rest.join('/');
        },
      });
    });
  });

  describe('createApi', () => {
    it('static', () => {
      const createApi: CreateApi = vi.fn();
      createApi({
        path: '/',
        // @ts-expect-error: render is not valid
        render: 'foo',
        method: 'GET',
        // @ts-expect-error: null is not valid Response
        handler: () => null,
      });
      createApi({
        path: '/',
        render: 'static',
        // @ts-expect-error: method is not valid
        method: 'foo',
        handler: async () => Response.json('test'),
      });
      createApi({
        path: '/',
        render: 'static',
        method: 'GET',
        // @ts-expect-error: null is not valid
        handler: () => null,
      });
      // @ts-expect-error: handler is not valid
      createApi({ path: '/', render: 'static', method: 'GET', handler: 123 });

      // good
      createApi({
        path: '/',
        render: 'static',
        method: 'GET',
        handler: async () => {
          return new Response('Hello World');
        },
      });
    });
    it('dynamic', () => {
      const createApi: CreateApi = vi.fn();
      createApi({
        path: '/',
        // @ts-expect-error: render not valid
        render: 'foo',
        method: 'GET',
        // @ts-expect-error: handler not valid
        handler: () => null,
      });
      createApi({
        path: '/foo',
        render: 'dynamic',
        handlers: {
          // @ts-expect-error: null is not valid
          GET: () => null,
        },
      });
      // @ts-expect-error: handler is not valid
      createApi({ path: '/', render: 'dynamic', method: 'GET', handler: 123 });

      // good
      createApi({
        path: '/foo/[slug]',
        render: 'dynamic',
        handlers: {
          POST: async (req) => {
            return new Response('Hello World ' + new URL(req.url).pathname);
          },
        },
      });
      createApi({
        path: '/search',
        render: 'dynamic',
        handlers: {
          QUERY: async (req) => {
            return Response.json(await req.json());
          },
        },
      });
    });
  });

  describe('createPages', () => {
    it('empty', () => {
      const mockedCreatePages: typeof createPages = vi.fn();

      // @ts-expect-error: null is not a valid return type
      mockedCreatePages(async () => null);

      // @ts-expect-error: page result is not returned
      const _emptyRouterDynamic = mockedCreatePages(async ({ createPage }) => {
        createPage({ render: 'dynamic', path: '/', component: () => 'Hello' });
      });

      // @ts-expect-error: page result is not returned
      const _emptyRouterStatic = mockedCreatePages(async ({ createPage }) => {
        createPage({ render: 'static', path: '/', component: () => 'Hello' });
      });

      // good and empty
      const _emptyRouter = mockedCreatePages(async () => []);
      expectType<TypeEqual<PathsForPages<typeof _emptyRouter>, string>>(true);
    });

    it('static', () => {
      const mockedCreatePages: typeof createPages = vi.fn();

      // good and single page
      const _singlePageRouter = mockedCreatePages(async ({ createPage }) => [
        createPage({ render: 'static', path: '/', component: () => 'Hello' }),
      ]);
      expectType<TypeEqual<PathsForPages<typeof _singlePageRouter>, '/'>>(true);

      // good with multiple pages
      const _multiplePageRouter = mockedCreatePages(async ({ createPage }) => [
        createPage({ render: 'static', path: '/', component: () => 'Hello' }),
        createPage({ render: 'static', path: '/foo', component: () => 'Foo' }),
        createPage({
          render: 'static',
          path: '/bar/[slug]',
          staticPaths: ['a', 'b'] as const,
          component: () => 'Bar',
        }),
        createPage({
          render: 'static',
          path: '/buzz/[...slug]',
          staticPaths: [['a'], ['b', 'c'], ['hello', 'world']] as const,
          component: () => 'Bar',
        }),
      ]);
      expectType<
        TypeEqual<
          PathsForPages<typeof _multiplePageRouter>,
          | '/'
          | '/foo'
          | '/bar/a'
          | '/bar/b'
          | '/buzz/a'
          | '/buzz/b/c'
          | '/buzz/hello/world'
        >
      >(true);
    });

    it('dynamic', () => {
      const mockedCreatePages: typeof createPages = vi.fn();

      // good and single page
      const _singlePageRouter = mockedCreatePages(async ({ createPage }) => [
        createPage({ render: 'dynamic', path: '/', component: () => 'Hello' }),
      ]);
      expectType<TypeEqual<PathsForPages<typeof _singlePageRouter>, '/'>>(true);

      // good with multiple pages
      const _multiplePageRouter = mockedCreatePages(async ({ createPage }) => [
        createPage({ render: 'dynamic', path: '/', component: () => 'Hello' }),
        createPage({ render: 'dynamic', path: '/foo', component: () => 'Foo' }),
        createPage({
          render: 'dynamic',
          path: '/bar/[slug]',
          component: () => 'Bar',
        }),
        createPage({
          render: 'dynamic',
          path: '/buzz/thing/[...slug]',
          component: () => 'Bar',
        }),
      ]);
      expectType<
        TypeEqual<
          PathsForPages<typeof _multiplePageRouter>,
          '/' | '/foo' | `/bar/${string}` | `/buzz/thing/${string}`
        >
      >(true);
    });

    it('dynamic with prefixed slugs', () => {
      const mockedCreatePages: typeof createPages = vi.fn();

      const _prefixedRouter = mockedCreatePages(async ({ createPage }) => [
        createPage({
          render: 'dynamic',
          path: '/@[username]',
          component: () => 'Profile',
        }),
        createPage({
          render: 'dynamic',
          path: '/u-[id]',
          component: () => 'User',
        }),
      ]);
      expectType<
        TypeEqual<
          PathsForPages<typeof _prefixedRouter>,
          `/@${string}` | `/u-${string}`
        >
      >(true);
    });

    it('static with prefixed slugs', () => {
      const mockedCreatePages: typeof createPages = vi.fn();

      const _prefixedStaticRouter = mockedCreatePages(
        async ({ createPage }) => [
          createPage({
            render: 'static',
            path: '/@[username]',
            staticPaths: ['joe', 'alice'] as const,
            component: () => 'Profile',
          }),
        ],
      );
      expectType<
        TypeEqual<
          PathsForPages<typeof _prefixedStaticRouter>,
          '/@joe' | '/@alice'
        >
      >(true);
    });

    it('static + dynamic mixed', () => {
      const mockedCreatePages: typeof createPages = vi.fn();

      // good and simple
      const _simpleRouter = mockedCreatePages(async ({ createPage }) => [
        createPage({ render: 'dynamic', path: '/', component: () => 'Hello' }),
        createPage({
          render: 'static',
          path: '/about',
          component: () => 'about me',
        }),
      ]);
      expectType<
        TypeEqual<PathsForPages<typeof _simpleRouter>, '/' | '/about'>
      >(true);

      // good and complex
      const _complexRouter = complexTestRouter(mockedCreatePages);
      expectType<
        TypeEqual<
          PathsForPages<typeof _complexRouter>,
          | '/client/dynamic'
          | '/client/static'
          | `/server/one/${string}`
          | `/server/two/${string}/${string}`
          | `/server/wild/${string}`
          | `/server/oneAndWild/${string}/${string}`
          | '/server/static/static-echo'
          | '/server/static/static-echo-2'
          | '/server/static/static-echo/static-echo-2'
          | '/server/static/hello/hello-2'
          | '/static/wild/hello/hello-2'
          | '/static/wild/bar'
          | '/static/wild/foo/foo-2/foo-3'
        >
      >(true);
    });

    it('exactPath', () => {
      const mockedCreatePages: typeof createPages = vi.fn();
      const _exactRouter = mockedCreatePages(async ({ createPage }) => [
        createPage({
          render: 'static',
          path: '/about',
          component: () => 'about me',
        }),
        createPage({
          render: 'static',
          path: '/exact/[slug]',
          exactPath: true,
          component: () => 'exact',
        }),
      ]);
      expectType<
        TypeEqual<
          PathsForPages<typeof _exactRouter>,
          '/about' | '/exact/[slug]'
        >
      >(true);

      const exactFlag = Math.random() < 0.5;
      const _flagRouter = mockedCreatePages(async ({ createPage }) => [
        createPage({
          render: 'dynamic',
          path: '/blog/[slug]',
          exactPath: exactFlag,
          component: () => 'blog',
        }),
      ]);
      expectType<
        TypeEqual<PathsForPages<typeof _flagRouter>, `/blog/${string}`>
      >(true);
    });

    it('static catch-all with empty tuple resolves to root', () => {
      const mockedCreatePages: typeof createPages = vi.fn();
      const _rootCatchAllRouter = mockedCreatePages(async ({ createPage }) => [
        createPage({
          render: 'static',
          path: '/[...slug]',
          staticPaths: [[], ['a', 'b']] as const,
          component: () => 'CatchAll',
        }),
        createPage({
          render: 'static',
          path: '/docs/[...slug]',
          staticPaths: [[], ['guide']] as const,
          component: () => 'DocsCatchAll',
        }),
      ]);
      expectType<
        TypeEqual<
          PathsForPages<typeof _rootCatchAllRouter>,
          '/' | '/a/b' | '/docs' | '/docs/guide'
        >
      >(true);

      const _groupedCatchAllRouter = mockedCreatePages(
        async ({ createPage }) => [
          createPage({
            render: 'static',
            path: '/(group)/[...slug]',
            staticPaths: [[]] as const,
            component: () => 'GroupedCatchAll',
          }),
        ],
      );
      expectType<TypeEqual<PathsForPages<typeof _groupedCatchAllRouter>, '/'>>(
        true,
      );
    });
  });
});

const configuredRouterMock = createConfiguredRouter as MockedFunction<
  typeof createConfiguredRouter
>;

vi.mock('../src/router/create-pages-utils/router.js', () => ({
  createConfiguredRouter: vi.fn(),
}));

beforeEach(() => {
  vi.resetAllMocks();
});

function injectedFunctions() {
  expect(configuredRouterMock).toHaveBeenCalledTimes(1);
  assert(configuredRouterMock.mock.calls[0]?.[0].getConfigs);
  return {
    getConfigs: configuredRouterMock.mock.calls[0][0].getConfigs,
  };
}

describe('createPages pages and layouts', () => {
  it('creates a simple static page', async () => {
    const TestPage = () => null;
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/test',
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();

    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [{ name: 'test', type: 'literal' }],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it('creates a simple dynamic page', async () => {
    const TestPage = () => null;
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/test',
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test': { isStatic: false, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [{ name: 'test', type: 'literal' }],
        isStatic: false,
        slices: [],
      },
    ]);
  });

  it('creates a simple static api', async () => {
    createPages(async ({ createApi }) => [
      createApi({
        path: '/test',
        render: 'static',
        method: 'GET',
        handler: async () => {
          return new Response('Hello World');
        },
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'api',
        pathSpec: [{ type: 'literal', name: 'test' }],
        isStatic: true,
        handler: expect.any(Function),
      },
    ]);
    const [{ handler }] = Array.from(await getConfigs()) as any;
    const res = await handler(
      new Request(new URL('http://localhost:3000/test')),
    );
    expect(res.headers.get('content-type')).toEqual('text/plain;charset=UTF-8');
    const text = await res.text();
    expect(text).toEqual('Hello World');
    expect(res.status).toEqual(200);
  });

  it('creates a simple dynamic api', async () => {
    createPages(async ({ createApi }) => [
      createApi({
        path: '/test/[slug]',
        render: 'dynamic',
        handlers: {
          GET: async () => {
            return new Response('Hello World');
          },
        },
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'api',
        pathSpec: [
          { type: 'literal', name: 'test' },
          { type: 'group', name: 'slug' },
        ],
        isStatic: false,
        handler: expect.any(Function),
      },
    ]);
    const [{ handler }] = Array.from(await getConfigs()) as any;
    const res = await handler(
      new Request(new URL('http://localhost:3000/test/foo')),
    );
    expect(res.headers.get('content-type')).toEqual('text/plain;charset=UTF-8');
    const text = await res.text();
    expect(text).toEqual('Hello World');
    expect(res.status).toEqual(200);
  });

  it('creates a simple static page with a layout', async () => {
    const TestPage = () => null;
    const TestLayout = ({ children }: PropsWithChildren) => children;
    createPages(async ({ createPage, createLayout }) => [
      createLayout({
        render: 'static',
        path: '/',
        component: TestLayout,
      }),
      createPage({
        render: 'static',
        path: '/test',
        component: TestPage,
      }),
    ]);

    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'layout:/': { isStatic: true, renderer: expect.any(Function) },
          'page:/test': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [{ name: 'test', type: 'literal' }],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it('creates a simple dynamic page with a layout', async () => {
    const TestPage = () => null;
    const TestLayout = ({ children }: PropsWithChildren) => children;
    createPages(async ({ createPage, createLayout }) => [
      createLayout({
        render: 'dynamic',
        path: '/',
        component: TestLayout,
      }),
      createPage({
        render: 'dynamic',
        path: '/test',
        component: TestPage,
      }),
    ]);

    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'layout:/': { isStatic: false, renderer: expect.any(Function) },
          'page:/test': { isStatic: false, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [{ name: 'test', type: 'literal' }],
        isStatic: false,
        slices: [],
      },
    ]);
  });

  it('expands a dynamic page by its static layout staticPaths', async () => {
    const TestPage = () => null;
    const TestLayout = ({ children }: PropsWithChildren) => children;
    createPages(async ({ createPage, createLayout }) => [
      createLayout({
        render: 'static',
        path: '/[lang]',
        staticPaths: ['en', 'ja'],
        component: TestLayout,
      }),
      createPage({
        render: 'dynamic',
        path: '/[lang]/post/[slug]',
        component: TestPage,
      }),
    ]);

    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    expect(
      configs.map((config) => [config.pathSpec, Object.keys(config.elements)]),
    ).toEqual(
      ['en', 'ja'].map((lang) => [
        [
          { type: 'literal', name: lang },
          { type: 'literal', name: 'post' },
          { type: 'group', name: 'slug' },
        ],
        [`layout:/[lang=${lang}]`, 'page:/[lang]/post/[slug]'],
      ]),
    );
    const layout = configs[1].elements['layout:/[lang=ja]'].renderer({
      routePath: '/ja/post/[slug]',
      query: undefined,
    });
    expect(layout.props.params.lang).toBe('ja');
  });

  it('ranks an expanded dynamic page by its declared path', async () => {
    const TestPage = () => null;
    const TestLayout = ({ children }: PropsWithChildren) => children;
    createPages(async ({ createPage, createLayout }) => [
      createLayout({
        render: 'static',
        path: '/[lang]',
        staticPaths: ['en'],
        component: TestLayout,
      }),
      createPage({
        render: 'dynamic',
        path: '/[lang]/post/[slug]',
        component: TestPage,
      }),
      createPage({
        render: 'dynamic',
        path: '/en/post/[slug]',
        component: TestPage,
      }),
    ]);

    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    expect(
      configs.map((config) => Object.keys(config.elements).at(-1)),
    ).toEqual(['page:/en/post/[slug]', 'page:/[lang]/post/[slug]']);
  });

  it('expands nested static layouts by the staticPaths they share', async () => {
    const TestPage = () => null;
    const TestLayout = ({ children }: PropsWithChildren) => children;
    createPages(async ({ createPage, createLayout }) => [
      createLayout({
        render: 'static',
        path: '/[lang]',
        staticPaths: ['en', 'ja'],
        component: TestLayout,
      }),
      createLayout({
        render: 'static',
        path: '/[lang]/[section]',
        staticPaths: [
          ['en', 'docs'],
          ['fr', 'blog'],
        ],
        component: TestLayout,
      }),
      createLayout({
        render: 'static',
        path: '/[lang]/[section]/post',
        component: TestLayout,
      }),
      createPage({
        render: 'dynamic',
        path: '/[lang]/[section]/post/[slug]',
        component: TestPage,
      }),
    ]);

    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    expect(
      configs.map((config) => [config.pathSpec, Object.keys(config.elements)]),
    ).toEqual([
      [
        [
          { type: 'literal', name: 'en' },
          { type: 'literal', name: 'docs' },
          { type: 'literal', name: 'post' },
          { type: 'group', name: 'slug' },
        ],
        [
          'layout:/[lang=en]',
          'layout:/[lang=en]/[section=docs]',
          'layout:/[lang=en]/[section=docs]/post',
          'page:/[lang]/[section]/post/[slug]',
        ],
      ],
    ]);
  });

  it('gives layouts that share a concrete path their own slots', async () => {
    const TestPage = () => null;
    const TestLayout = ({ children }: PropsWithChildren) => children;
    createPages(async ({ createPage, createLayout }) => [
      createLayout({
        render: 'static',
        path: '/[lang]',
        staticPaths: ['en'],
        component: TestLayout,
      }),
      createPage({
        render: 'dynamic',
        path: '/[lang]/post/[slug]',
        component: TestPage,
      }),
      createLayout({
        render: 'static',
        path: '/en',
        component: TestLayout,
      }),
      createPage({
        render: 'dynamic',
        path: '/en/help/[slug]',
        component: TestPage,
      }),
    ]);

    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    expect(configs.map((config) => Object.keys(config.elements))).toEqual([
      ['layout:/en', 'page:/en/help/[slug]'],
      ['layout:/[lang=en]', 'page:/[lang]/post/[slug]'],
    ]);
  });

  it('encodes param names in layout slot IDs', async () => {
    const TestPage = () => null;
    const TestLayout = ({ children }: PropsWithChildren) => children;
    createPages(async ({ createPage, createLayout }) => [
      createLayout({
        render: 'static',
        path: '/[lang=en]',
        component: TestLayout,
      }),
      createPage({
        render: 'dynamic',
        path: '/[lang=en]/[slug]',
        component: TestPage,
      }),
    ]);

    const { getConfigs } = injectedFunctions();
    const [config] = Array.from(await getConfigs()) as any[];
    expect(Object.keys(config.elements)).toEqual([
      'layout:/[lang%3Den]',
      'page:/[lang=en]/[slug]',
    ]);
  });

  it('escapes brackets in plain segments of layout slot IDs', async () => {
    const TestPage = () => null;
    const TestLayout = ({ children }: PropsWithChildren) => children;
    createPages(async ({ createPage, createLayout }) => [
      createLayout({
        render: 'static',
        path: '/docs/[...parts]',
        staticPaths: [['guides', 'install']],
        component: TestLayout,
      }),
      createPage({
        render: 'dynamic',
        path: '/docs/[...parts]/view',
        component: TestPage,
      }),
      createLayout({
        render: 'static',
        path: '/docs/[...parts=guides/install]',
        component: TestLayout,
      } as never),
      createPage({
        render: 'static',
        path: '/docs/[...parts=guides/install]/edit',
        component: TestPage,
      } as never),
    ]);

    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    const layoutIds = configs.flatMap((config) =>
      Object.keys(config.elements).filter((id) => id.startsWith('layout:')),
    );
    expect(layoutIds.sort()).toEqual([
      'layout:/docs/%5B...parts=guides/install%5D',
      'layout:/docs/[...parts=guides/install]',
    ]);
  });

  it('passes a static catch-all layout every segment of its values', async () => {
    const TestPage = () => null;
    const TestLayout = ({ children }: PropsWithChildren) => children;
    createPages(async ({ createPage, createLayout }) => [
      createLayout({
        render: 'static',
        path: '/docs/[...parts]',
        staticPaths: [
          ['guides', 'install'],
          ['guides', 'deploy'],
        ],
        component: TestLayout,
      }),
      createPage({
        render: 'dynamic',
        path: '/docs/[...parts]/view',
        component: TestPage,
      }),
      createPage({
        render: 'static',
        path: '/docs/[...parts]/edit',
        staticPaths: [['guides', 'install']],
        component: TestPage,
      }),
    ]);

    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    const layoutIds = configs.map((config) => Object.keys(config.elements)[0]);
    expect(layoutIds).toEqual([
      'layout:/docs/[...parts=guides/install]',
      'layout:/docs/[...parts=guides/install]',
      'layout:/docs/[...parts=guides/deploy]',
    ]);
    for (const config of configs) {
      const id = Object.keys(config.elements)[0]!;
      const layout = config.elements[id].renderer({
        routePath: '/docs',
        query: undefined,
      });
      expect(layout.props.params.parts).toEqual(
        id.endsWith('deploy]') ? ['guides', 'deploy'] : ['guides', 'install'],
      );
    }
  });

  it('leaves params without staticPaths undefined in a static layout', async () => {
    const TestPage = () => null;
    const TestLayout = ({ children }: PropsWithChildren) => children;
    createPages(async ({ createPage, createLayout }) => [
      createLayout({
        render: 'static',
        path: '/[lang]',
        staticPaths: ['en'],
        component: TestLayout,
      }),
      createLayout({
        render: 'static',
        path: '/[lang]/[section]',
        component: TestLayout,
      }),
      createPage({
        render: 'dynamic',
        path: '/[lang]/[section]/[slug]',
        component: TestPage,
      }),
    ]);

    const { getConfigs } = injectedFunctions();
    const [config] = Array.from(await getConfigs()) as any[];
    expect(Object.keys(config.elements)).toEqual([
      'layout:/[lang=en]',
      'layout:/[lang=en]/[section]',
      'page:/[lang]/[section]/[slug]',
    ]);
    const layout = config.elements['layout:/[lang=en]/[section]'].renderer({
      routePath: '/en/docs/[slug]',
      query: undefined,
    });
    expect(layout.props.params.lang).toBe('en');
    expect(layout.props.params.section).toBeUndefined();
  });

  it('creates a simple static slice', async () => {
    const TestPage = () => null;
    const TestSlice = () => null;
    createPages(async ({ createSlice, createPage }) => [
      createPage({
        render: 'static',
        path: '/',
        component: TestPage,
        slices: ['slice001'],
      }),
      createSlice({
        render: 'static',
        component: TestSlice,
        id: 'slice001',
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [],
        isStatic: true,
        slices: ['slice001'],
      },
      {
        type: 'slice',
        id: 'slice001',
        isStatic: true,
        renderer: expect.any(Function),
      },
    ]);
  });

  it('creates a simple dynamic page with slices', async () => {
    const TestPage = () => null;
    const TestSlice = () => null;
    createPages(async ({ createSlice, createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/',
        component: TestPage,
        slices: ['slice001'],
      }),
      createSlice({
        render: 'static',
        component: TestSlice,
        id: 'slice001',
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/': { isStatic: false, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [],
        isStatic: false,
        slices: ['slice001'],
      },
      {
        type: 'slice',
        id: 'slice001',
        isStatic: true,
        renderer: expect.any(Function),
      },
    ]);
  });

  it('attaches slices to a static page declared under a pathless group', async () => {
    const TestPage = () => null;
    const TestSlice = () => null;
    createPages(async ({ createSlice, createPage }) => [
      createPage({
        render: 'static',
        path: '/(group)/foo',
        component: TestPage,
        slices: ['slice001'],
      }),
      createSlice({
        render: 'static',
        component: TestSlice,
        id: 'slice001',
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = (await getConfigs()) as {
      type: string;
      slices?: string[];
    }[];
    const route = configs.find((c) => c.type === 'route');
    expect(route?.slices).toEqual(['slice001']);
  });

  it('attaches slices to a dynamic page declared under a pathless group', async () => {
    const TestPage = () => null;
    const TestSlice = () => null;
    createPages(async ({ createSlice, createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/(group)/[lang]',
        component: TestPage,
        slices: ['slice001'],
      }),
      createSlice({
        render: 'static',
        component: TestSlice,
        id: 'slice001',
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = (await getConfigs()) as {
      type: string;
      slices?: string[];
    }[];
    const route = configs.find((c) => c.type === 'route');
    expect(route?.slices).toEqual(['slice001']);
  });

  it('attaches slices to every concrete instance of a static slug page declared under a pathless group', async () => {
    const TestPage = () => null;
    const TestSlice = () => null;
    createPages(async ({ createSlice, createPage }) => [
      createPage({
        render: 'static',
        path: '/(group)/[lang]/about',
        staticPaths: ['en', 'fr'] as const,
        component: TestPage,
        slices: ['slice001'],
      }),
      createSlice({
        render: 'static',
        component: TestSlice,
        id: 'slice001',
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = (await getConfigs()) as {
      type: string;
      path?: { name?: string; type: string }[];
      slices?: string[];
    }[];
    const routes = configs.filter((c) => c.type === 'route');
    expect(routes).toHaveLength(2);
    for (const route of routes) {
      expect(route.slices).toEqual(['slice001']);
    }
  });

  it('creates a wildcard page with slices', async () => {
    const TestPage = () => null;
    const TestSlice = () => null;
    createPages(async ({ createSlice, createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/test/[...wildcard]',
        component: TestPage,
        slices: ['slice001'],
      }),
      createSlice({
        render: 'static',
        component: TestSlice,
        id: 'slice001',
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test/[...wildcard]': {
            isStatic: false,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'test', type: 'literal' },
          { name: 'wildcard', type: 'wildcard' },
        ],
        isStatic: false,
        slices: ['slice001'],
      },
      {
        type: 'slice',
        id: 'slice001',
        isStatic: true,
        renderer: expect.any(Function),
      },
    ]);
  });

  it('creates a slice with slug pattern', async () => {
    const TestPage = () => null;
    const TestSlice = (_props: { params: { id: string } }) => null;
    createPages(async ({ createSlice, createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/',
        component: TestPage,
      }),
      createSlice({
        render: 'dynamic',
        component: TestSlice,
        id: 'tooltip/[id]',
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs());
    const sliceConfig = configs.find(
      (c: any) => c.type === 'slice' && c.id === 'tooltip/[id]',
    );
    expect(sliceConfig).toEqual({
      type: 'slice',
      id: 'tooltip/[id]',
      pathSpec: [
        { type: 'literal', name: 'tooltip' },
        { type: 'group', name: 'id' },
      ],
      isStatic: false,
      renderer: expect.any(Function),
    });
  });

  it('creates a slice with nested slug pattern', async () => {
    const TestPage = () => null;
    const TestSlice = (_props: { params: { category: string; id: string } }) =>
      null;
    createPages(async ({ createSlice, createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/',
        component: TestPage,
      }),
      createSlice({
        render: 'dynamic',
        component: TestSlice,
        id: 'items/[category]/[id]',
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs());
    const sliceConfig = configs.find(
      (c: any) => c.type === 'slice' && c.id === 'items/[category]/[id]',
    );
    expect(sliceConfig).toEqual({
      type: 'slice',
      id: 'items/[category]/[id]',
      pathSpec: [
        { type: 'literal', name: 'items' },
        { type: 'group', name: 'category' },
        { type: 'group', name: 'id' },
      ],
      isStatic: false,
      renderer: expect.any(Function),
    });
  });

  it('slug slice renderer passes params and children placeholder as props', async () => {
    const TestPage = () => null;
    const TestSlice = (_props: { params: { id: string } }) => null;
    createPages(async ({ createSlice, createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/',
        component: TestPage,
      }),
      createSlice({
        render: 'dynamic',
        component: TestSlice,
        id: 'tooltip/[id]',
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs());
    const sliceConfig = configs.find(
      (c: any) => c.type === 'slice' && c.id === 'tooltip/[id]',
    ) as any;
    const element = await sliceConfig.renderer({ id: '123' });
    expect(element).toBeDefined();
    expect(element.props.params).toEqual({ id: '123' });
    expect(element.props.children.type).toBe(Children);
  });

  it('static slice without slug has no pathSpec', async () => {
    const TestPage = () => null;
    const TestSlice = () => null;
    createPages(async ({ createSlice, createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/',
        component: TestPage,
      }),
      createSlice({
        render: 'static',
        component: TestSlice,
        id: 'simple',
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs());
    const sliceConfig = configs.find(
      (c: any) => c.type === 'slice' && c.id === 'simple',
    );
    expect(sliceConfig).toEqual({
      type: 'slice',
      id: 'simple',
      isStatic: true,
      renderer: expect.any(Function),
    });
    expect(sliceConfig).not.toHaveProperty('pathSpec');
  });

  it('static slug slice expands staticPaths into concrete entries', async () => {
    const TestPage = () => null;
    const TestSlice = (_props: { params: { id: string } }) => null;
    createPages(async ({ createSlice, createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/',
        component: TestPage,
      }),
      createSlice({
        render: 'static',
        component: TestSlice,
        id: 'dynamic/[id]',
        staticPaths: ['foo', 'bar'],
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs());
    const sliceConfigs = configs.filter((c: any) => c.type === 'slice');
    expect(sliceConfigs).toHaveLength(2);
    expect(sliceConfigs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'slice',
          id: 'dynamic/foo',
          isStatic: true,
        }),
        expect.objectContaining({
          type: 'slice',
          id: 'dynamic/bar',
          isStatic: true,
        }),
      ]),
    );
    // Concrete entries are literal — no pathSpec.
    sliceConfigs.forEach((c: any) => expect(c).not.toHaveProperty('pathSpec'));
    // Renderer binds the slug param: invoking the wrapper passes the
    // mapped slug value through to the user's component as a prop.
    const fooConfig = sliceConfigs.find((c: any) => c.id === 'dynamic/foo');
    const wrapper = await (fooConfig as any).renderer();
    const inner = (wrapper as any).type((wrapper as any).props);
    expect(inner.props.params).toEqual({ id: 'foo' });
  });

  it.each([{}, { staticPaths: undefined }])(
    'static slug page fails without staticPaths: %o',
    async (config) => {
      createPages(async ({ createPage }) => [
        // @ts-expect-error: staticPaths is required for static slug pages
        createPage({
          render: 'static',
          path: '/posts/[slug]',
          component: () => null,
          ...config,
        }),
      ]);
      const { getConfigs } = injectedFunctions();
      await expect(getConfigs).rejects.toThrowError(
        /Static page \/posts\/\[slug\] has params, so it needs staticPaths/,
      );
    },
  );

  it.each([{}, { staticPaths: undefined }])(
    'static slug api fails without staticPaths: %o',
    async (config) => {
      createPages(async ({ createApi }) => [
        createApi({
          render: 'static',
          path: '/feeds/[category].txt',
          method: 'GET',
          handler: async () => new Response(''),
          ...config,
        }),
      ]);
      const { getConfigs } = injectedFunctions();
      await expect(getConfigs).rejects.toThrowError(
        /Static API \/feeds\/\[category\]\.txt has params, so it needs staticPaths/,
      );
    },
  );

  it('dynamic page fails with two catch-all segments', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/[...a]/x/[...b]',
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(
      /more than one catch-all segment/,
    );
  });

  it('static slug slice fails when staticPaths is missing', async () => {
    createPages(async ({ createSlice, createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/',
        component: () => null,
      }),
      // @ts-expect-error: staticPaths is required for slug slices
      createSlice({
        render: 'static',
        component: () => null,
        id: 'dynamic/[id]',
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(
      /Static slice with slug requires staticPaths/,
    );
  });

  it('static slug slice fails when staticPaths length does not match slugs', async () => {
    createPages(async ({ createSlice, createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/',
        component: () => null,
      }),
      createSlice({
        render: 'static',
        component: () => null,
        id: 'items/[category]/[id]',
        // @ts-expect-error: each entry must be [string, string] for two slugs
        staticPaths: ['only-one'],
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(
      'staticPaths does not match with slug pattern',
    );
  });

  it('fails when two slices share the same id', async () => {
    createPages(async ({ createSlice }) => [
      createSlice({
        render: 'static',
        id: 'dup',
        component: () => null,
      }),
      createSlice({
        render: 'dynamic',
        id: 'dup',
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError('Duplicated slice id: dup');
  });

  it('fails when a static slug slice expansion produces a duplicate concrete id', async () => {
    createPages(async ({ createSlice }) => [
      createSlice({
        render: 'static',
        id: 'items/[id]',
        component: () => null,
        staticPaths: ['a', 'a'],
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(
      'Duplicated slice id: items/a',
    );
  });

  it('creates a nested static page', async () => {
    const TestPage = () => null;
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/test/nested',
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test/nested': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'test', type: 'literal' },
          { name: 'nested', type: 'literal' },
        ],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it('creates a nested static page with nested layout', async () => {
    const TestPage = () => null;
    createPages(async ({ createPage, createLayout }) => [
      createPage({
        render: 'static',
        path: '/test/nested',
        component: TestPage,
      }),
      createLayout({
        render: 'static',
        path: '/test/nested',
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test/nested': {
            isStatic: true,
            renderer: expect.any(Function),
          },
          'layout:/test/nested': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'test', type: 'literal' },
          { name: 'nested', type: 'literal' },
        ],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it('creates a nested dynamic page', async () => {
    const TestPage = () => null;
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/test/nested',
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test/nested': {
            isStatic: false,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'test', type: 'literal' },
          { name: 'nested', type: 'literal' },
        ],
        isStatic: false,
        slices: [],
      },
    ]);
  });

  it('creates a static page with slugs', async () => {
    const TestPage = vi.fn();
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/test/[a]/[b]',
        staticPaths: [
          ['w', 'x'],
          ['y', 'z'],
        ],
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test/w/x': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'test', type: 'literal' },
          { name: 'w', type: 'literal' },
          { name: 'x', type: 'literal' },
        ],
        pathPatternSpec: [
          { name: 'test', type: 'literal' },
          { name: 'a', type: 'group' },
          { name: 'b', type: 'group' },
        ],
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        elements: {
          'page:/test/y/z': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'test', type: 'literal' },
          { name: 'y', type: 'literal' },
          { name: 'z', type: 'literal' },
        ],
        pathPatternSpec: [
          { name: 'test', type: 'literal' },
          { name: 'a', type: 'group' },
          { name: 'b', type: 'group' },
        ],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it('creates a dynamic page with slugs', async () => {
    const TestPage = vi.fn();
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/test/[a]/[b]',
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test/[a]/[b]': {
            isStatic: false,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'test', type: 'literal' },
          { name: 'a', type: 'group' },
          { name: 'b', type: 'group' },
        ],
        isStatic: false,
        slices: [],
      },
    ]);
  });

  it('creates a static page with wildcards', async () => {
    const TestPage = vi.fn();
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/test/[...path]',
        staticPaths: [['a', 'b']],
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test/a/b': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'test', type: 'literal' },
          { name: 'a', type: 'literal' },
          { name: 'b', type: 'literal' },
        ],
        pathPatternSpec: [
          { name: 'test', type: 'literal' },
          { name: 'path', type: 'wildcard' },
        ],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it('creates a dynamic page with wildcards', async () => {
    const TestPage = vi.fn();
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/test/[...path]',
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test/[...path]': {
            isStatic: false,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'test', type: 'literal' },
          { name: 'path', type: 'wildcard' },
        ],
        isStatic: false,
        slices: [],
      },
    ]);
  });

  it('creates a dynamic catch-all route that handles index', async () => {
    const TestPage = vi.fn();
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/[...catchAll]',
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/[...catchAll]': {
            isStatic: false,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [{ name: 'catchAll', type: 'wildcard' }],
        isStatic: false,
        slices: [],
      },
    ]);
  });

  it('root route comes before wildcard route in priority ordering', async () => {
    const IndexPage = vi.fn();
    const NotFoundPage = vi.fn();
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/[...notFound]',
        component: NotFoundPage,
      }),
      createPage({
        render: 'dynamic',
        path: '/',
        component: IndexPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = await getConfigs();
    // Verify both routes exist
    expect(configs).toHaveLength(2);
    // Verify root route comes first (before wildcard route)
    const rootRoute = Array.from(configs).find(
      (config) => config.type === 'route' && config.pathSpec.length === 0,
    );
    const wildcardRoute = Array.from(configs).find(
      (config) =>
        config.type === 'route' &&
        config.pathSpec.length === 1 &&
        config.pathSpec[0]?.type === 'wildcard',
    );
    expect(rootRoute).toBeDefined();
    expect(wildcardRoute).toBeDefined();
    expect(Array.from(configs).indexOf(rootRoute!)).toBeLessThan(
      Array.from(configs).indexOf(wildcardRoute!),
    );
  });

  it('literal route takes priority over dynamic slug route at same depth', async () => {
    const AboutPage = vi.fn();
    const SlugPage = vi.fn();
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/[slug]',
        component: SlugPage,
      }),
      createPage({
        render: 'dynamic',
        path: '/about',
        component: AboutPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = await getConfigs();
    expect(configs).toHaveLength(2);
    const literalRoute = Array.from(configs).find(
      (config) =>
        config.type === 'route' &&
        config.pathSpec.length === 1 &&
        config.pathSpec[0]?.type === 'literal',
    );
    const slugRoute = Array.from(configs).find(
      (config) =>
        config.type === 'route' &&
        config.pathSpec.length === 1 &&
        config.pathSpec[0]?.type === 'group',
    );
    expect(literalRoute).toBeDefined();
    expect(slugRoute).toBeDefined();
    expect(Array.from(configs).indexOf(literalRoute!)).toBeLessThan(
      Array.from(configs).indexOf(slugRoute!),
    );
  });

  it('slug with more fixed text takes priority at same depth', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/[slug]',
        component: () => null,
      }),
      createPage({
        render: 'dynamic',
        path: '/v[id]',
        component: () => null,
      }),
      createPage({
        render: 'dynamic',
        path: '/[file].json',
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    expect(configs.map((config) => Object.keys(config.elements))).toEqual([
      ['page:/[file].json'],
      ['page:/v[id]'],
      ['page:/[slug]'],
    ]);
  });

  it('slug with fixed text takes priority before a later wildcard', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/[slug]/[name]',
        component: () => null,
      }),
      createPage({
        render: 'dynamic',
        path: '/post-[id]/[...rest]',
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    expect(configs.map((config) => Object.keys(config.elements))).toEqual([
      ['page:/post-[id]/[...rest]'],
      ['page:/[slug]/[name]'],
    ]);
  });

  it.each([
    '',
    '.',
    '..',
    '../dashboard',
    'a/b',
    'a\\b',
    'a?b',
    'a#b',
    '(draft)',
    '%2e%2e',
    '.%2E',
    '..%2Fdashboard',
    '.\t.',
    'a\nb',
    'encoded%20path',
    '100%',
    'a^b',
    'a|b',
  ])('fails for the staticPaths value %j', async (value) => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/blog/[slug]',
        staticPaths: [value],
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(
      `Invalid staticPaths value: ${JSON.stringify(value)}`,
    );
  });

  it('fails for a staticPaths value that is not a path segment in a wildcard', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/docs/[...path]',
        staticPaths: [['a', '..']],
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(
      'Invalid staticPaths value: ".."',
    );
  });

  it('fails for a staticPaths value that is not a path segment in an api', async () => {
    createPages(async ({ createApi }) => [
      createApi({
        render: 'static',
        path: '/feed/[name]',
        method: 'GET',
        staticPaths: ['..'],
        handler: async () => new Response(''),
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(
      'Invalid staticPaths value: ".."',
    );
  });

  it.each(['..', '%2e%2e'])(
    'fails for the staticPaths value %j in a slice',
    async (value) => {
      createPages(async ({ createPage, createSlice }) => [
        createPage({ render: 'dynamic', path: '/', component: () => null }),
        createSlice({
          render: 'static',
          id: 'note/[id]',
          staticPaths: [value],
          component: () => null,
        }),
      ]);
      const { getConfigs } = injectedFunctions();
      await expect(getConfigs).rejects.toThrowError(
        `Invalid staticPaths value: ${JSON.stringify(value)}`,
      );
    },
  );

  it('fails for a staticPaths value that is not a path segment in a layout', async () => {
    createPages(async ({ createLayout, createPage }) => [
      createLayout({
        render: 'static',
        path: '/[lang]',
        staticPaths: ['..'],
        component: ({ children }) => children,
      }),
      createPage({
        render: 'dynamic',
        path: '/[lang]/about',
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(
      'Invalid staticPaths value: ".."',
    );
  });

  it('fails for a layout staticPaths value that reads as a route group', async () => {
    createPages(async ({ createLayout, createPage }) => [
      createLayout({
        render: 'static',
        path: '/[lang]',
        staticPaths: ['(draft)'],
        component: ({ children }) => children,
      }),
      createPage({
        render: 'dynamic',
        path: '/[lang]/about',
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(
      'Invalid staticPaths value: "(draft)"',
    );
  });

  it('accepts a staticPaths value in parentheses for an api and a slice', async () => {
    createPages(async ({ createApi, createPage, createSlice }) => [
      createPage({ render: 'dynamic', path: '/', component: () => null }),
      createApi({
        render: 'static',
        path: '/feed/[name]',
        method: 'GET',
        staticPaths: ['(draft)'],
        handler: async () => new Response(''),
      }),
      createSlice({
        render: 'static',
        id: 'note/[id]',
        staticPaths: ['(draft)'],
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    expect(
      configs.some(
        (config) =>
          config.type === 'api' && config.pathSpec[1]?.name === '(draft)',
      ),
    ).toBe(true);
    expect(
      configs.some(
        (config) => config.type === 'slice' && config.id === 'note/(draft)',
      ),
    ).toBe(true);
  });

  it('fails for a static page path that would end in index.html', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/blog/[slug]',
        staticPaths: ['index.html'],
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(
      'Invalid static path: /blog/index.html',
    );
  });

  it('fails for a static page path that would end in index.html once its route group is removed', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/blog/[slug]/(group)',
        staticPaths: ['index.html'],
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(
      'Invalid static path: /blog/index.html',
    );
  });

  it('fails for a static api path that would end in index.html', async () => {
    createPages(async ({ createApi }) => [
      createApi({
        render: 'static',
        path: '/feed/[name]',
        method: 'GET',
        staticPaths: ['index.html'],
        handler: async () => new Response(''),
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(
      'Invalid static path: /feed/index.html',
    );
  });

  it('fails for a dynamic page path that would end in a layout value of index.html', async () => {
    createPages(async ({ createLayout, createPage }) => [
      createLayout({
        render: 'static',
        path: '/[lang]',
        staticPaths: ['index.html'],
        component: ({ children }) => children,
      }),
      createPage({
        render: 'dynamic',
        path: '/[lang]',
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(
      'Invalid static path: /index.html',
    );
  });

  it('accepts index.html as a slice value and as a layout value above a page', async () => {
    createPages(async ({ createLayout, createPage, createSlice }) => [
      createLayout({
        render: 'static',
        path: '/[lang]',
        staticPaths: ['index.html'],
        component: ({ children }) => children,
      }),
      createPage({
        render: 'dynamic',
        path: '/[lang]/about',
        component: () => null,
      }),
      createSlice({
        render: 'static',
        id: 'document/[name]',
        staticPaths: ['index.html'],
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    expect(
      configs.some(
        (config) =>
          config.type === 'slice' && config.id === 'document/index.html',
      ),
    ).toBe(true);
    expect(
      configs.some(
        (config) =>
          config.type === 'route' &&
          config.pathSpec[0]?.name === 'index.html' &&
          config.pathSpec[1]?.name === 'about',
      ),
    ).toBe(true);
  });

  it('accepts staticPaths values with dots and parentheses inside a segment', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/blog/[slug]',
        staticPaths: ['v1.0.0', '..a', 'a(b)', 'bar.json'],
        component: () => null,
      }),
      createPage({
        render: 'static',
        path: '/post-[id]',
        staticPaths: ['..', '(x)'],
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(Array.from(await getConfigs())).toHaveLength(6);
  });

  it('passes decoded params to a dynamic page', async () => {
    const received: Record<string, unknown>[] = [];
    const Page = (props: Record<string, unknown>) => {
      received.push(props);
      return null;
    };
    createPages(async ({ createPage }) => [
      createPage({ render: 'dynamic', path: '/d/[slug]', component: Page }),
    ]);
    const { getConfigs } = injectedFunctions();
    const [config] = Array.from(await getConfigs()) as any[];
    let node = config.elements['page:/d/[slug]'].renderer({
      routePath: '/d/caf%C3%A9',
      query: undefined,
    });
    while (node && typeof node.type === 'function') {
      node = node.type(node.props);
    }
    expect(received.pop()).toMatchObject({
      params: { slug: 'caf\u00e9' },
      path: '/d/caf%C3%A9',
    });
  });

  it('fails if static paths do not match the slug pattern', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/test/[a]/[b]',
        // @ts-expect-error: staticPaths should be an array of strings or [string, string][]
        staticPaths: [['w']] as const,
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(
      'staticPaths does not match with slug pattern',
    );
  });

  it('creates a static page with slugs containing dots (version numbers)', async () => {
    const TestPage = vi.fn();
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/docs/[version]',
        staticPaths: ['v1.0.0', 'v1.1.0', 'v2.0.0'] as const,
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/docs/v1.0.0': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'docs', type: 'literal' },
          { name: 'v1.0.0', type: 'literal' },
        ],
        pathPatternSpec: [
          { name: 'docs', type: 'literal' },
          { name: 'version', type: 'group' },
        ],
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        elements: {
          'page:/docs/v1.1.0': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'docs', type: 'literal' },
          { name: 'v1.1.0', type: 'literal' },
        ],
        pathPatternSpec: [
          { name: 'docs', type: 'literal' },
          { name: 'version', type: 'group' },
        ],
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        elements: {
          'page:/docs/v2.0.0': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'docs', type: 'literal' },
          { name: 'v2.0.0', type: 'literal' },
        ],
        pathPatternSpec: [
          { name: 'docs', type: 'literal' },
          { name: 'version', type: 'group' },
        ],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it.each<[string, (fns: CreatePagesFns) => unknown, string]>([
    [
      'a page path with "%"',
      ({ createPage }) =>
        createPage({
          render: 'dynamic',
          path: '/caf%C3%A9',
          component: () => null,
        }),
      'path',
    ],
    [
      'a layout path with "%"',
      ({ createLayout }) =>
        createLayout({
          render: 'static',
          path: '/caf%C3%A9',
          component: () => null,
        }),
      'path',
    ],
    [
      'an api path with "%"',
      ({ createApi }) =>
        createApi({
          render: 'dynamic',
          path: '/caf%C3%A9',
          handlers: { GET: async () => new Response() },
        }),
      'path',
    ],
    [
      'a page path with "^"',
      ({ createPage }) =>
        createPage({ render: 'dynamic', path: '/a^b', component: () => null }),
      'path',
    ],
    [
      'an api path with "%" in parentheses',
      ({ createApi }) =>
        createApi({
          render: 'dynamic',
          path: '/(50%)/data',
          handlers: { GET: async () => new Response() },
        }),
      'path',
    ],
    [
      'a page path with "|"',
      ({ createPage }) =>
        createPage({ render: 'dynamic', path: '/a|b', component: () => null }),
      'path',
    ],
    [
      'a slice id with "%"',
      ({ createSlice }) =>
        createSlice({
          render: 'static',
          id: 'caf%C3%A9',
          component: () => null,
        }),
      'slice ID',
    ],
  ])('fails for %s', async (_, declare, label) => {
    createPages(async (fns) => {
      declare(fns);
      return [];
    });
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(
      `A ${label} cannot contain "%", "^" or "|"`,
    );
  });

  it.each(['/a?b', '/a#b', '/a\\b', '/a\nb', '/a\u0000b/[slug]'])(
    'fails for the page path %j',
    async (path) => {
      createPages(async ({ createPage }) => {
        createPage({
          render: 'dynamic',
          path: path as never,
          component: () => null,
        });
        return [];
      });
      const { getConfigs } = injectedFunctions();
      await expect(getConfigs).rejects.toThrowError(
        'A path cannot contain "?", "#", "\\" or a control character',
      );
    },
  );

  it('accepts route group names outside the route text rule', async () => {
    createPages(async ({ createPage, createLayout }) => [
      createLayout({ render: 'static', path: '/(50%)', component: () => null }),
      createPage({
        render: 'static',
        path: '/(50%)/about',
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs());
    expect(configs.map((config) => config.pathSpec)).toContainEqual([
      { type: 'literal', name: 'about' },
    ]);
  });

  it('keeps spaces in static slugs', async () => {
    const TestPage = vi.fn();
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/pokemon/[name]',
        staticPaths: ['Mr. Mime', 'Porygon-Z', 'Type: Null'] as const,
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/pokemon/Mr. Mime': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'pokemon', type: 'literal' },
          { name: 'Mr. Mime', type: 'literal' },
        ],
        pathPatternSpec: [
          { name: 'pokemon', type: 'literal' },
          { name: 'name', type: 'group' },
        ],
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        elements: {
          'page:/pokemon/Porygon-Z': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'pokemon', type: 'literal' },
          { name: 'Porygon-Z', type: 'literal' },
        ],
        pathPatternSpec: [
          { name: 'pokemon', type: 'literal' },
          { name: 'name', type: 'group' },
        ],
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        elements: {
          'page:/pokemon/Type: Null': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'pokemon', type: 'literal' },
          { name: 'Type: Null', type: 'literal' },
        ],
        pathPatternSpec: [
          { name: 'pokemon', type: 'literal' },
          { name: 'name', type: 'group' },
        ],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it('allows to disable SSR on static and dynamic pages', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/static',
        component: () => null,
        unstable_noSsr: true,
      }),
      createPage({
        render: 'dynamic',
        path: '/dynamic',
        component: () => null,
        unstable_noSsr: true,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/static': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: true,
        pathSpec: [{ name: 'static', type: 'literal' }],
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        elements: {
          'page:/dynamic': { isStatic: false, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: true,
        pathSpec: [{ name: 'dynamic', type: 'literal' }],
        isStatic: false,
        slices: [],
      },
    ]);
  });

  it('disables SSR on a static page with slugs and staticPaths', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/post/[id]',
        staticPaths: ['a', 'b'],
        component: () => null,
        unstable_noSsr: true,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = (await getConfigs()) as { type: string; noSsr?: boolean }[];
    const routes = configs.filter((c) => c.type === 'route');
    expect(routes).toHaveLength(2);
    for (const route of routes) {
      expect(route.noSsr).toBe(true);
    }
  });

  it('disables SSR on an exactPath static page with slug-looking segments', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/post/[id]',
        exactPath: true,
        component: () => null,
        unstable_noSsr: true,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = (await getConfigs()) as { type: string; noSsr?: boolean }[];
    const route = configs.find((c) => c.type === 'route');
    expect(route?.noSsr).toBe(true);
  });

  it('disables SSR on a dynamic wildcard page', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/files/[...path]',
        component: () => null,
        unstable_noSsr: true,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = (await getConfigs()) as { type: string; noSsr?: boolean }[];
    const route = configs.find((c) => c.type === 'route');
    expect(route?.noSsr).toBe(true);
  });

  it('disables SSR on an exactPath dynamic page with slug-looking segments', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/post/[id]',
        exactPath: true,
        component: () => null,
        unstable_noSsr: true,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = (await getConfigs()) as { type: string; noSsr?: boolean }[];
    const route = configs.find((c) => c.type === 'route');
    expect(route?.noSsr).toBe(true);
  });

  it.each([
    {
      kind: 'a page path',
      register: ({ createPage }: CreatePagesFns) =>
        createPage({
          render: 'dynamic',
          path: '/[id]/[id]',
          component: () => null,
        }),
    },
    {
      kind: 'a layout path',
      register: ({ createLayout }: CreatePagesFns) =>
        createLayout({
          render: 'static',
          path: '/[id]/[...id]',
          component: () => null,
        }),
    },
    {
      kind: 'an API path',
      register: ({ createApi }: CreatePagesFns) =>
        createApi({
          render: 'dynamic',
          path: '/[id]/[id]',
          handlers: { GET: async () => new Response() },
        }),
    },
    {
      kind: 'a slice ID',
      register: ({ createSlice }: CreatePagesFns) =>
        createSlice({
          render: 'dynamic',
          id: 'items/[id]/[id]',
          component: () => null,
        }),
    },
  ])('rejects a repeated param name in $kind', async ({ register }) => {
    createPages(async (fns) => [register(fns)]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(
      'Duplicated param name in path:',
    );
  });

  it('keeps repeated brackets in an exact path', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/[id]/[id]',
        exactPath: true,
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs()).resolves.toHaveLength(1);
  });

  it.each([
    {
      name: 'dynamic pages in two groups',
      register: ({ createPage }: CreatePagesFns) => [
        createPage({
          render: 'dynamic',
          path: '/(a)/test',
          component: () => null,
        }),
        createPage({
          render: 'dynamic',
          path: '/(b)/test',
          component: () => null,
        }),
      ],
      message: 'Duplicated path: /(b)/test',
    },
    {
      name: 'a static and a dynamic page in two groups',
      register: ({ createPage }: CreatePagesFns) => [
        createPage({
          render: 'static',
          path: '/(a)/test',
          component: () => null,
        }),
        createPage({
          render: 'dynamic',
          path: '/(b)/test',
          component: () => null,
        }),
      ],
      message: 'Duplicated path: /(b)/test',
    },
    {
      name: 'a static page and a staticPaths value',
      register: ({ createPage }: CreatePagesFns) => [
        createPage({
          render: 'static',
          path: '/foo',
          component: () => null,
        }),
        createPage({
          render: 'static',
          path: '/[id]',
          staticPaths: ['foo'],
          component: () => null,
        }),
      ],
      message: 'Duplicated path: /foo',
    },
    {
      name: 'a static and a dynamic layout',
      register: ({ createLayout }: CreatePagesFns) => [
        createLayout({
          render: 'static',
          path: '/',
          component: ({ children }) => children,
        }),
        createLayout({
          render: 'dynamic',
          path: '/',
          component: ({ children }) => children,
        }),
      ],
      message: 'Duplicated layout path: /',
    },
  ])('fails for $name at one path', async ({ register, message }) => {
    createPages(async (fns) => register(fns) as never);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(message);
  });

  it.each([
    {
      name: 'a dynamic API and then a static API with staticPaths',
      register: ({ createApi }: CreatePagesFns) => [
        createApi({
          render: 'dynamic',
          path: '/api/[id]',
          handlers: { POST: async () => new Response('posted') },
        }),
        createApi({
          render: 'static',
          path: '/api/[id]',
          staticPaths: ['foo'],
          method: 'GET',
          handler: async () => new Response('static'),
        }),
      ],
      message: 'Duplicated api path: /api/[id]',
    },
    {
      name: 'a static API with staticPaths and then a dynamic API',
      register: ({ createApi }: CreatePagesFns) => [
        createApi({
          render: 'static',
          path: '/api/[id]',
          staticPaths: ['foo'],
          method: 'GET',
          handler: async () => new Response('static'),
        }),
        createApi({
          render: 'dynamic',
          path: '/api/[id]',
          handlers: { POST: async () => new Response('posted') },
        }),
      ],
      message: 'Duplicated api path: /api/[id]',
    },
    {
      name: 'a static page with staticPaths and then a dynamic API',
      register: ({ createPage, createApi }: CreatePagesFns) => [
        createPage({
          render: 'static',
          path: '/api/[id]',
          staticPaths: ['foo'],
          component: () => null,
        }),
        createApi({
          render: 'dynamic',
          path: '/api/[id]',
          handlers: { POST: async () => new Response('posted') },
        }),
      ],
      message: 'Duplicated api path: /api/[id]',
    },
    {
      name: 'a dynamic API and then a static page with staticPaths',
      register: ({ createPage, createApi }: CreatePagesFns) => [
        createApi({
          render: 'dynamic',
          path: '/api/[id]',
          handlers: { POST: async () => new Response('posted') },
        }),
        createPage({
          render: 'static',
          path: '/api/[id]',
          staticPaths: ['foo'],
          component: () => null,
        }),
      ],
      message: 'Duplicated path: /api/[id]',
    },
  ])('fails for $name at one declared path', async ({ register, message }) => {
    createPages(async (fns) => register(fns) as never);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError(message);
  });

  it.each([
    {
      name: 'two dynamic pages',
      register: ({ createPage }: CreatePagesFns) => [
        createPage({
          render: 'dynamic',
          path: '/users/[id]',
          component: () => null,
        }),
        createPage({
          render: 'dynamic',
          path: '/users/[name]',
          component: () => null,
        }),
      ],
      message: 'Duplicated path: /users/[name]',
    },
    {
      name: 'two catch-all pages in two groups',
      register: ({ createPage }: CreatePagesFns) => [
        createPage({
          render: 'dynamic',
          path: '/(a)/[...a]',
          component: () => null,
        }),
        createPage({
          render: 'dynamic',
          path: '/(b)/[...b]',
          component: () => null,
        }),
      ],
      message: 'Duplicated path: /(b)/[...b]',
    },
    {
      name: 'a dynamic page and a dynamic API',
      register: ({ createPage, createApi }: CreatePagesFns) => [
        createPage({
          render: 'dynamic',
          path: '/users/[id]',
          component: () => null,
        }),
        createApi({
          render: 'dynamic',
          path: '/users/[name]',
          handlers: { GET: async () => new Response('user') },
        }),
      ],
      message: 'Duplicated api path: /users/[name]',
    },
    {
      name: 'two dynamic pages with a static page between them',
      register: ({ createPage }: CreatePagesFns) => [
        createPage({
          render: 'dynamic',
          path: '/[id]',
          component: () => null,
        }),
        createPage({
          render: 'static',
          path: '/[id]',
          staticPaths: ['foo'],
          component: () => null,
        }),
        createPage({
          render: 'dynamic',
          path: '/[name]',
          component: () => null,
        }),
      ],
      message: 'Duplicated path: /[name]',
    },
  ])(
    'fails for $name that differ only in param names',
    async ({ register, message }) => {
      createPages(async (fns) => register(fns) as never);
      const { getConfigs } = injectedFunctions();
      await expect(getConfigs).rejects.toThrowError(message);
    },
  );

  it('registers a static page with staticPaths and a dynamic page at one pattern', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/[id]',
        staticPaths: ['foo'],
        component: () => null,
      }),
      createPage({
        render: 'dynamic',
        path: '/[id]',
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    expect(configs.map((config) => Object.keys(config.elements))).toEqual([
      ['page:/foo'],
      ['page:/[id]'],
    ]);
  });

  it('registers an exact path with a literal [] and a dynamic page', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/users/[]',
        exactPath: true,
        component: () => null,
      } as never),
      createPage({
        render: 'dynamic',
        path: '/users/[id]',
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    expect(configs.map((config) => Object.keys(config.elements))).toEqual([
      ['page:/users/[]'],
      ['page:/users/[id]'],
    ]);
  });

  it('passes no params to an exact path that looks like params', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/exact/[slug]/v[...rest]',
        exactPath: true,
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const [config] = Array.from(await getConfigs()) as any[];
    const page = config.elements['page:/exact/[slug]/v[...rest]'].renderer({
      routePath: '/exact/[slug]/v[...rest]',
      query: undefined,
    });
    expect(page.props).toEqual({
      params: {},
      path: '/exact/[slug]/v[...rest]',
      children: expect.anything(),
    });
  });

  it('passes params to layout and slice getEtag', async () => {
    const layoutGetEtag = vi.fn(async () => 'l');
    const sliceGetEtag = vi.fn(async () => 's');
    const footerGetEtag = vi.fn(async () => 'f');
    createPages(async ({ createLayout, createPage, createSlice }) => [
      createLayout({
        render: 'dynamic',
        path: '/[lang]',
        component: ({ children }) => children,
        unstable_getEtag: layoutGetEtag,
      }),
      createPage({
        render: 'dynamic',
        path: '/[lang]',
        component: () => null,
      }),
      createSlice({
        render: 'dynamic',
        id: 'tooltip/[id]',
        component: () => null,
        unstable_getEtag: sliceGetEtag,
      }),
      createSlice({
        render: 'dynamic',
        id: 'footer',
        component: () => null,
        unstable_getEtag: footerGetEtag,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs());
    const route = configs.find((c) => c.type === 'route');
    assert(route?.type === 'route');
    const layout = route.elements['layout:/[lang]'];
    assert(layout?.getEtagFromOptions);
    await layout.getEtagFromOptions({ routePath: '/en', query: undefined });
    expect(layoutGetEtag).toHaveBeenCalledWith({ params: { lang: 'en' } });
    const slice = configs.find(
      (c) => c.type === 'slice' && c.id === 'tooltip/[id]',
    );
    assert(slice?.type === 'slice' && slice.getEtagFromParams);
    await slice.getEtagFromParams({ id: '1' });
    expect(sliceGetEtag).toHaveBeenCalledWith({ params: { id: '1' } });
    const footer = configs.find((c) => c.type === 'slice' && c.id === 'footer');
    assert(footer?.type === 'slice' && footer.getEtagFromParams);
    await footer.getEtagFromParams();
    expect(footerGetEtag).toHaveBeenCalledWith({ params: {} });
  });

  it('passes a static path value that looks like a param as is', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/[id]',
        staticPaths: ['v[...rest]'],
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const [config] = Array.from(await getConfigs()) as any[];
    const element = config.elements['page:/v[...rest]'].renderer({
      routePath: '/v[...rest]',
      query: undefined,
    });
    const page = element.type(element.props);
    expect(page.props).toEqual({
      params: { id: 'v[...rest]' },
      path: '/v[...rest]',
      children: expect.anything(),
    });
  });

  it('passes a static param named path in params, next to the path prop', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/docs/[...path]',
        staticPaths: [['guides', 'install']],
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const [config] = Array.from(await getConfigs());
    assert(config?.type === 'route');
    const element = config.elements['page:/docs/guides/install']?.renderer({
      routePath: '/docs/guides/install',
      query: undefined,
    }) as ReactElement<object, (props: object) => ReactElement>;
    const page = element.type(element.props);
    expect(page.props).toEqual({
      params: { path: ['guides', 'install'] },
      path: '/docs/guides/install',
      children: expect.anything(),
    });
  });

  it('passes an empty query to a dynamic page without one, and none to a static page', async () => {
    const getEtag = vi.fn(async () => undefined);
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/dynamic',
        component: () => null,
        unstable_getEtag: getEtag,
      }),
      createPage({ render: 'static', path: '/static', component: () => null }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs());
    const getPage = (path: string) => {
      const config = configs.find(
        (c) => c.type === 'route' && `page:${path}` in c.elements,
      );
      assert(config?.type === 'route');
      const page = config.elements[`page:${path}`];
      assert(page);
      return page;
    };
    const getPageProps = (path: string, query: string | undefined) =>
      (
        getPage(path).renderer({
          routePath: path,
          query,
        }) as ReactElement<object>
      ).props;
    expect(getPageProps('/dynamic', '')).toHaveProperty('query', '');
    expect(getPageProps('/dynamic', 'a=1')).toHaveProperty('query', 'a=1');
    expect(getPageProps('/static', undefined)).not.toHaveProperty('query');
    expect(getPageProps('/static', 'a=1')).not.toHaveProperty('query');
    await getPage('/dynamic').getEtagFromOptions?.({
      routePath: '/dynamic',
      query: '',
    });
    expect(getEtag).toHaveBeenCalledWith(
      expect.objectContaining({ query: '' }),
    );
  });

  it('registers layouts at one path in two groups', async () => {
    createPages(async ({ createPage, createLayout }) => [
      createLayout({
        render: 'static',
        path: '/(a)',
        component: ({ children }) => children,
      }),
      createLayout({
        render: 'static',
        path: '/(b)',
        component: ({ children }) => children,
      }),
      createPage({
        render: 'static',
        path: '/(a)/x',
        component: () => null,
      }),
      createPage({
        render: 'static',
        path: '/(b)/y',
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    expect(configs.map((config) => Object.keys(config.elements))).toEqual([
      ['layout:/(a)', 'page:/x'],
      ['layout:/(b)', 'page:/y'],
    ]);
  });

  it('fails if duplicated dynamic paths are registered', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/test',
        component: () => null,
      }),
      createPage({
        render: 'dynamic',
        path: '/test',
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError('Duplicated path: /test');
  });

  it('fails if duplicated static paths are registered', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/test',
        component: () => null,
      }),
      createPage({
        render: 'static',
        path: '/test',
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError('Duplicated path: /test');
  });

  it('fails if duplicated static and dynamic paths override each other', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/test',
        component: () => null,
      }),
      createPage({
        render: 'static',
        path: '/test',
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError('Duplicated path: /test');
  });

  it('fails if canonical and trailing-slash paths override each other', async () => {
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/test',
        component: () => null,
      }),
      createPage({
        render: 'dynamic',
        path: '/test/' as never,
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError('Duplicated path: /test/');
  });

  it('fails when a page is registered on a path already used by an api', async () => {
    createPages(async ({ createPage, createApi }) => [
      createApi({
        path: '/test',
        render: 'static',
        method: 'GET',
        handler: async () => new Response('ok'),
      }),
      createPage({
        render: 'dynamic',
        path: '/test',
        component: () => null,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError('Duplicated path: /test');
  });

  it('fails when an api is registered on a path already used by a page', async () => {
    createPages(async ({ createPage, createApi }) => [
      createPage({
        render: 'dynamic',
        path: '/test',
        component: () => null,
      }),
      createApi({
        path: '/test',
        render: 'static',
        method: 'GET',
        handler: async () => new Response('ok'),
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError('Duplicated api path: /test');
  });

  it('fails when two apis are registered on the same path', async () => {
    createPages(async ({ createApi }) => [
      createApi({
        path: '/test',
        render: 'static',
        method: 'GET',
        handler: async () => new Response('ok'),
      }),
      createApi({
        path: '/test',
        render: 'dynamic',
        handlers: { POST: async () => new Response('ok') },
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError('Duplicated api path: /test');
  });

  it('creates a complex router', async () => {
    const TestPage = vi.fn();
    complexTestRouter(createPages, TestPage);

    const { getConfigs } = injectedFunctions();

    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        pathSpec: [
          {
            type: 'literal',
            name: 'static',
          },
          {
            type: 'literal',
            name: 'wild',
          },
          {
            type: 'literal',
            name: 'foo',
          },
          {
            type: 'literal',
            name: 'foo-2',
          },
          {
            type: 'literal',
            name: 'foo-3',
          },
        ],
        pathPatternSpec: [
          {
            type: 'literal',
            name: 'static',
          },
          {
            type: 'literal',
            name: 'wild',
          },
          {
            type: 'wildcard',
            name: 'wild',
          },
        ],
        rootElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        routeElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        elements: {
          'page:/static/wild/foo/foo-2/foo-3': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        noSsr: false,
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        pathSpec: [
          {
            type: 'literal',
            name: 'server',
          },
          {
            type: 'literal',
            name: 'static',
          },
          {
            type: 'literal',
            name: 'static-echo',
          },
          {
            type: 'literal',
            name: 'static-echo-2',
          },
        ],
        pathPatternSpec: [
          {
            type: 'literal',
            name: 'server',
          },
          {
            type: 'literal',
            name: 'static',
          },
          {
            type: 'group',
            name: 'echo',
          },
          {
            type: 'group',
            name: 'echo2',
          },
        ],
        rootElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        routeElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        elements: {
          'page:/server/static/static-echo/static-echo-2': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        noSsr: false,
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        pathSpec: [
          {
            type: 'literal',
            name: 'server',
          },
          {
            type: 'literal',
            name: 'static',
          },
          {
            type: 'literal',
            name: 'hello',
          },
          {
            type: 'literal',
            name: 'hello-2',
          },
        ],
        pathPatternSpec: [
          {
            type: 'literal',
            name: 'server',
          },
          {
            type: 'literal',
            name: 'static',
          },
          {
            type: 'group',
            name: 'echo',
          },
          {
            type: 'group',
            name: 'echo2',
          },
        ],
        rootElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        routeElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        elements: {
          'page:/server/static/hello/hello-2': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        noSsr: false,
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        pathSpec: [
          {
            type: 'literal',
            name: 'static',
          },
          {
            type: 'literal',
            name: 'wild',
          },
          {
            type: 'literal',
            name: 'hello',
          },
          {
            type: 'literal',
            name: 'hello-2',
          },
        ],
        pathPatternSpec: [
          {
            type: 'literal',
            name: 'static',
          },
          {
            type: 'literal',
            name: 'wild',
          },
          {
            type: 'wildcard',
            name: 'wild',
          },
        ],
        rootElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        routeElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        elements: {
          'page:/static/wild/hello/hello-2': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        noSsr: false,
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        pathSpec: [
          {
            type: 'literal',
            name: 'server',
          },
          {
            type: 'literal',
            name: 'two',
          },
          {
            type: 'group',
            name: 'echo',
          },
          {
            type: 'group',
            name: 'echo2',
          },
        ],
        rootElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        routeElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        elements: {
          'page:/server/two/[echo]/[echo2]': {
            isStatic: false,
            renderer: expect.any(Function),
          },
        },
        noSsr: false,
        isStatic: false,
        slices: [],
      },
      {
        type: 'route',
        pathSpec: [
          {
            type: 'literal',
            name: 'server',
          },
          {
            type: 'literal',
            name: 'oneAndWild',
          },
          {
            type: 'group',
            name: 'slug',
          },
          {
            type: 'wildcard',
            name: 'wild',
          },
        ],
        rootElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        routeElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        elements: {
          'page:/server/oneAndWild/[slug]/[...wild]': {
            isStatic: false,
            renderer: expect.any(Function),
          },
        },
        noSsr: false,
        isStatic: false,
        slices: [],
      },
      {
        type: 'route',
        pathSpec: [
          {
            type: 'literal',
            name: 'server',
          },
          {
            type: 'literal',
            name: 'static',
          },
          {
            type: 'literal',
            name: 'static-echo',
          },
        ],
        pathPatternSpec: [
          {
            type: 'literal',
            name: 'server',
          },
          {
            type: 'literal',
            name: 'static',
          },
          {
            type: 'group',
            name: 'echo',
          },
        ],
        rootElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        routeElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        elements: {
          'page:/server/static/static-echo': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        noSsr: false,
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        pathSpec: [
          {
            type: 'literal',
            name: 'server',
          },
          {
            type: 'literal',
            name: 'static',
          },
          {
            type: 'literal',
            name: 'static-echo-2',
          },
        ],
        pathPatternSpec: [
          {
            type: 'literal',
            name: 'server',
          },
          {
            type: 'literal',
            name: 'static',
          },
          {
            type: 'group',
            name: 'echo',
          },
        ],
        rootElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        routeElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        elements: {
          'page:/server/static/static-echo-2': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        noSsr: false,
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        pathSpec: [
          {
            type: 'literal',
            name: 'static',
          },
          {
            type: 'literal',
            name: 'wild',
          },
          {
            type: 'literal',
            name: 'bar',
          },
        ],
        pathPatternSpec: [
          {
            type: 'literal',
            name: 'static',
          },
          {
            type: 'literal',
            name: 'wild',
          },
          {
            type: 'wildcard',
            name: 'wild',
          },
        ],
        rootElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        routeElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        elements: {
          'page:/static/wild/bar': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        noSsr: false,
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        pathSpec: [
          {
            type: 'literal',
            name: 'server',
          },
          {
            type: 'literal',
            name: 'one',
          },
          {
            type: 'group',
            name: 'echo',
          },
        ],
        rootElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        routeElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        elements: {
          'page:/server/one/[echo]': {
            isStatic: false,
            renderer: expect.any(Function),
          },
        },
        noSsr: false,
        isStatic: false,
        slices: [],
      },
      {
        type: 'route',
        pathSpec: [
          {
            type: 'literal',
            name: 'server',
          },
          {
            type: 'literal',
            name: 'wild',
          },
          {
            type: 'wildcard',
            name: 'wild',
          },
        ],
        rootElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        routeElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        elements: {
          'page:/server/wild/[...wild]': {
            isStatic: false,
            renderer: expect.any(Function),
          },
        },
        noSsr: false,
        isStatic: false,
        slices: [],
      },
      {
        type: 'route',
        pathSpec: [
          {
            type: 'literal',
            name: 'client',
          },
          {
            type: 'literal',
            name: 'static',
          },
        ],
        rootElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        routeElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        elements: {
          'page:/client/static': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        noSsr: false,
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        pathSpec: [
          {
            type: 'literal',
            name: 'client',
          },
          {
            type: 'literal',
            name: 'dynamic',
          },
        ],
        rootElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        routeElement: {
          isStatic: true,
          renderer: expect.any(Function),
        },
        elements: {
          'page:/client/dynamic': {
            isStatic: false,
            renderer: expect.any(Function),
          },
        },
        noSsr: false,
        isStatic: false,
        slices: [],
      },
    ]);
  });

  it('rejects createPage calls after the router has been configured', async () => {
    let savedCreatePage: CreatePage | undefined;
    createPages(async ({ createPage }) => {
      savedCreatePage = createPage;
      return null as never;
    });
    const { getConfigs } = injectedFunctions();
    await getConfigs();
    expect(() =>
      savedCreatePage?.({
        render: 'static',
        path: '/late',
        component: () => null,
      }),
    ).toThrowError('createPage no longer available');
  });

  it('rejects createLayout calls after the router has been configured', async () => {
    let savedCreateLayout: CreateLayout | undefined;
    createPages(async ({ createLayout }) => {
      savedCreateLayout = createLayout;
      return null as never;
    });
    const { getConfigs } = injectedFunctions();
    await getConfigs();
    expect(() =>
      savedCreateLayout?.({
        render: 'static',
        path: '/late',
        component: () => null,
      }),
    ).toThrowError('createLayout no longer available');
  });

  it('rejects createApi calls after the router has been configured', async () => {
    let savedCreateApi: CreateApi | undefined;
    createPages(async ({ createApi }) => {
      savedCreateApi = createApi;
      return null as never;
    });
    const { getConfigs } = injectedFunctions();
    await getConfigs();
    expect(() =>
      savedCreateApi?.({
        path: '/late',
        render: 'static',
        method: 'GET',
        handler: async () => new Response('ok'),
      }),
    ).toThrowError('createApi no longer available');
  });

  it('rejects createSlice calls after the router has been configured', async () => {
    let savedCreateSlice: CreateSlice | undefined;
    createPages(async ({ createSlice }) => {
      savedCreateSlice = createSlice;
      return null as never;
    });
    const { getConfigs } = injectedFunctions();
    await getConfigs();
    expect(() =>
      savedCreateSlice?.({
        render: 'static',
        id: 'late',
        component: () => null,
      }),
    ).toThrowError('createSlice no longer available');
  });

  it('rejects createRoot calls after the router has been configured', async () => {
    let savedCreateRoot: ((root: unknown) => void) | undefined;
    createPages(async ({ createRoot }) => {
      savedCreateRoot = createRoot as never;
      return null as never;
    });
    const { getConfigs } = injectedFunctions();
    await getConfigs();
    expect(() =>
      savedCreateRoot?.({ render: 'static', component: () => null }),
    ).toThrowError('createRoot no longer available');
  });
});

describe('createPages api', () => {
  it('creates a simple static api', async () => {
    createPages(async ({ createApi }) => [
      createApi({
        path: '/test',
        render: 'static',
        method: 'GET',
        handler: async () => {
          return new Response('Hello World');
        },
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'api',
        pathSpec: [{ type: 'literal', name: 'test' }],
        isStatic: true,
        handler: expect.any(Function),
      },
    ]);
    const [{ handler }] = Array.from(await getConfigs()) as any;
    const res = await handler(
      new Request(new URL('http://localhost:3000/test')),
    );
    expect(res.headers.get('content-type')).toEqual('text/plain;charset=UTF-8');
    const text = await res.text();
    expect(text).toEqual('Hello World');
    expect(res.status).toEqual(200);
  });

  it('creates a simple dynamic api', async () => {
    createPages(async ({ createApi }) => [
      createApi({
        path: '/test/[slug]',
        render: 'dynamic',
        handlers: {
          GET: async (req) => {
            return new Response('Hello World ' + req.url.split('/').at(-1)!);
          },
        },
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'api',
        pathSpec: [
          { type: 'literal', name: 'test' },
          { type: 'group', name: 'slug' },
        ],
        isStatic: false,
        handler: expect.any(Function),
      },
    ]);
    const [{ handler }] = Array.from(await getConfigs()) as any;
    const res = await handler(
      new Request(new URL('http://localhost:3000/test/foo')),
    );
    expect(res.headers.get('content-type')).toEqual('text/plain;charset=UTF-8');
    const text = await res.text();
    expect(text).toEqual('Hello World foo');
    expect(res.status).toEqual(200);
  });

  it('answers 405 with Allow for a method without a handler', async () => {
    createPages(async ({ createApi }) => [
      createApi({
        path: '/test',
        render: 'dynamic',
        handlers: {
          GET: async () => new Response('get'),
          POST: async () => new Response('post'),
        },
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const [{ handler }] = Array.from(await getConfigs()) as any;
    for (const method of ['DELETE', 'constructor']) {
      const res = await handler(
        new Request('http://localhost:3000/test', { method }),
      );
      expect(res.status, method).toEqual(405);
      expect(res.headers.get('allow'), method).toEqual('GET, POST');
    }
  });

  it('ignores an all handler the handlers object only inherits', async () => {
    createPages(async ({ createApi }) => [
      createApi({
        path: '/test',
        render: 'dynamic',
        handlers: Object.assign(
          Object.create({ all: async () => new Response('inherited') }),
          { GET: async () => new Response('get') },
        ),
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const [{ handler }] = Array.from(await getConfigs()) as any;
    const res = await handler(
      new Request('http://localhost:3000/test', { method: 'POST' }),
    );
    expect(res.status).toEqual(405);
    expect(res.headers.get('allow')).toEqual('GET');
  });

  it('sends a method the handlers object only inherits to all', async () => {
    createPages(async ({ createApi }) => [
      createApi({
        path: '/test',
        render: 'dynamic',
        handlers: { all: async () => new Response('all') },
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const [{ handler }] = Array.from(await getConfigs()) as any;
    const res = await handler(
      new Request('http://localhost:3000/test', { method: 'constructor' }),
    );
    expect(await res.text()).toEqual('all');
  });

  it('dispatches a QUERY handler and prefers it over all', async () => {
    createPages(async ({ createApi }) => [
      createApi({
        path: '/search',
        render: 'dynamic',
        handlers: {
          QUERY: async (req) => {
            const body = await req.json();
            return Response.json({ via: 'QUERY', body });
          },
          all: async () => Response.json({ via: 'all' }),
        },
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const [{ handler }] = Array.from(await getConfigs()) as any;
    const queryRes = await handler(
      new Request('http://localhost:3000/search', {
        method: 'QUERY',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ q: 'waku' }),
      }),
    );
    expect(queryRes.status).toEqual(200);
    expect(await queryRes.json()).toEqual({
      via: 'QUERY',
      body: { q: 'waku' },
    });
    const postRes = await handler(
      new Request('http://localhost:3000/search', { method: 'POST' }),
    );
    expect(await postRes.json()).toEqual({ via: 'all' });
  });

  it('static api with wildcard passes correct params', async () => {
    const receivedParams: unknown[] = [];
    createPages(async ({ createApi }) => [
      createApi({
        path: '/test/[...slugs]',
        render: 'static',
        method: 'GET',
        staticPaths: [['a', 'b'], ['c']],
        handler: async (_req, ctx) => {
          receivedParams.push((ctx as any).params);
          return new Response('ok');
        },
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    const apiConfigs = configs.filter((c: any) => c.type === 'api');
    expect(apiConfigs).toHaveLength(2);

    // Verify paths are all-literal
    expect(apiConfigs[0]!.pathSpec).toEqual([
      { type: 'literal', name: 'test' },
      { type: 'literal', name: 'a' },
      { type: 'literal', name: 'b' },
    ]);
    expect(apiConfigs[1]!.pathSpec).toEqual([
      { type: 'literal', name: 'test' },
      { type: 'literal', name: 'c' },
    ]);

    // Call handlers and verify params
    await apiConfigs[0]!.handler(
      new Request('http://localhost:3000/test/a/b'),
      { params: {} },
    );
    await apiConfigs[1]!.handler(new Request('http://localhost:3000/test/c'), {
      params: {},
    });
    expect(receivedParams).toEqual([{ slugs: ['a', 'b'] }, { slugs: ['c'] }]);
  });
});

describe('createPages - exactPath', () => {
  it('creates a simple static page', async () => {
    const TestPage = () => null;
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/test',
        exactPath: true,
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [{ name: 'test', type: 'literal' }],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it('creates a simple dynamic page', async () => {
    const TestPage = () => null;
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/test',
        exactPath: true,
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test': { isStatic: false, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [{ name: 'test', type: 'literal' }],
        isStatic: false,
        slices: [],
      },
    ]);
  });

  it('works with a slug path', async () => {
    const TestPage = vi.fn();
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/test/[slug]',
        exactPath: true,
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test/[slug]': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'test', type: 'literal' },
          { name: '[slug]', type: 'literal' },
        ],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it('works with a wildcard path', async () => {
    const TestPage = vi.fn();
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/test/[...wildcard]',
        exactPath: true,
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test/[...wildcard]': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'test', type: 'literal' },
          { name: '[...wildcard]', type: 'literal' },
        ],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it('works with wildcard and slug path', async () => {
    const TestPage = vi.fn();
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/test/[...wildcard]/[slug]',
        exactPath: true,
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test/[...wildcard]/[slug]': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'test', type: 'literal' },
          { name: '[...wildcard]', type: 'literal' },
          { name: '[slug]', type: 'literal' },
        ],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it('does not work with slug match', async () => {
    const TestPage = vi.fn();
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/test/[slug]',
        exactPath: true,
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test/[slug]': {
            isStatic: true,
            renderer: expect.any(Function),
          },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'test', type: 'literal' },
          { name: '[slug]', type: 'literal' },
        ],
        isStatic: true,
        slices: [],
      },
    ]);
  });
});

describe('createPages - grouped paths', () => {
  it('path with group', async () => {
    const TestPage = () => null;
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/(group)/test',
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [{ name: 'test', type: 'literal' }],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it('path with nested group', async () => {
    const TestPage = () => null;
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/(a)/test/(b)/foo',
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/test/foo': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { name: 'test', type: 'literal' },
          { name: 'foo', type: 'literal' },
        ],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it('fails when group path collides with literal', async () => {
    const TestPage = () => null;
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/(group)/test',
        component: TestPage,
      }),
      createPage({
        render: 'static',
        path: '/test',
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs).rejects.toThrowError('Duplicated path: /test');
  });

  it('supports grouped path with slug', async () => {
    const TestPage = () => null;
    createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/(group)/[slug]',
        staticPaths: ['x', 'y'],
        component: TestPage,
      }),
      createPage({
        render: 'static',
        path: '/(group)/z',
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'page:/x': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [{ type: 'literal', name: 'x' }],
        pathPatternSpec: [{ type: 'group', name: 'slug' }],
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        elements: {
          'page:/y': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        pathSpec: [{ type: 'literal', name: 'y' }],
        noSsr: false,
        pathPatternSpec: [{ type: 'group', name: 'slug' }],
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        elements: {
          'page:/z': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [{ type: 'literal', name: 'z' }],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it('supports grouped path with layout', async () => {
    const TestPage = () => null;
    const TestHomePage = () => null;
    const TestLayout = ({ children }: PropsWithChildren) => children;
    const TestRootLayout = ({ children }: PropsWithChildren) => children;
    createPages(async ({ createPage, createLayout }) => [
      createLayout({ render: 'static', path: '/', component: TestRootLayout }),
      createLayout({
        render: 'static',
        path: '/(group)',
        component: TestLayout,
      }),
      createPage({
        render: 'static',
        path: '/(group)/test',
        component: TestPage,
      }),
      createPage({
        render: 'static',
        path: '/(group)',
        component: TestHomePage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'layout:/': { isStatic: true, renderer: expect.any(Function) },
          'layout:/(group)': { isStatic: true, renderer: expect.any(Function) },
          'page:/test': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [{ name: 'test', type: 'literal' }],
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        elements: {
          'page:/': { isStatic: true, renderer: expect.any(Function) },
          'layout:/(group)': { isStatic: true, renderer: expect.any(Function) },
          'layout:/': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it('uses concrete layout ids for static layout under grouped dynamic segment', async () => {
    const TestPage = () => null;
    const TestLayout = ({ children }: PropsWithChildren) => children;
    createPages(async ({ createPage, createLayout }) => [
      createLayout({
        render: 'static',
        path: '/(group)/[lang]',
        component: TestLayout,
      }),
      createPage({
        render: 'static',
        path: '/(group)/[lang]/about',
        staticPaths: ['en', 'fr'] as const,
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    expect(await getConfigs()).toEqual([
      {
        type: 'route',
        elements: {
          'layout:/(group)/[lang=en]': {
            isStatic: true,
            renderer: expect.any(Function),
          },
          'page:/en/about': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { type: 'literal', name: 'en' },
          { type: 'literal', name: 'about' },
        ],
        pathPatternSpec: [
          { type: 'group', name: 'lang' },
          { type: 'literal', name: 'about' },
        ],
        isStatic: true,
        slices: [],
      },
      {
        type: 'route',
        elements: {
          'layout:/(group)/[lang=fr]': {
            isStatic: true,
            renderer: expect.any(Function),
          },
          'page:/fr/about': { isStatic: true, renderer: expect.any(Function) },
        },
        rootElement: { isStatic: true, renderer: expect.any(Function) },
        routeElement: { isStatic: true, renderer: expect.any(Function) },
        noSsr: false,
        pathSpec: [
          { type: 'literal', name: 'fr' },
          { type: 'literal', name: 'about' },
        ],
        pathPatternSpec: [
          { type: 'group', name: 'lang' },
          { type: 'literal', name: 'about' },
        ],
        isStatic: true,
        slices: [],
      },
    ]);
  });

  it('strips route groups in PathsForPages and PageProps', () => {
    const _groupedRouter = createPages(async ({ createPage }) => [
      createPage({
        render: 'static',
        path: '/(marketing)',
        component: Fake,
      }),
      createPage({
        render: 'static',
        path: '/(marketing)/about',
        component: Fake,
      }),
      createPage({
        render: 'static',
        path: '/(a)/foo/(b)/bar',
        component: Fake,
      }),
      createPage({
        render: 'static',
        path: '/(marketing)/blog/[slug]',
        staticPaths: ['hello', 'world'] as const,
        component: Fake,
      }),
      createPage({
        render: 'dynamic',
        path: '/(app)/dashboard/[id]',
        component: Fake,
      }),
      createPage({
        render: 'static',
        path: '/(legacy)/exact/[slug]',
        exactPath: true,
        component: Fake,
      }),
    ]);

    expectType<
      TypeEqual<
        PathsForPages<typeof _groupedRouter>,
        | '/'
        | '/about'
        | '/foo/bar'
        | '/blog/hello'
        | '/blog/world'
        | `/dashboard/${string}`
        | '/exact/[slug]'
      >
    >(true);

    expectType<TypeEqual<PageProps<'/(marketing)/about'>['path'], '/about'>>(
      true,
    );
    expectType<TypeEqual<PageProps<'/(marketing)'>['path'], '/'>>(true);
    expectType<
      TypeEqual<
        PageProps<'/(marketing)/blog/[slug]'>['path'],
        `/blog/${string}`
      >
    >(true);
    expectType<TypeEqual<PageProps<string>['path'], string>>(true);
    expectType<
      TypeEqual<PageProps<`/(group)/${string}`>['path'], `/${string}`>
    >(true);
    expectType<
      TypeEqual<PageProps<`/(group)/docs/${string}`>['path'], `/docs/${string}`>
    >(true);
  });

  it('layout renderer passes parent slug props without child slug for dynamic routes', async () => {
    const TestPage = () => null;
    const TestLayout = (_props: {
      children: ReactNode;
      params: { lang: string };
    }) => null;
    createPages(async ({ createPage, createLayout }) => [
      createLayout({
        render: 'dynamic',
        path: '/layout-props/[lang]',
        component: TestLayout,
      }),
      createPage({
        render: 'dynamic',
        path: '/layout-props/[lang]/[slug]',
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    const routeConfig = configs.find(
      (config) =>
        config.type === 'route' &&
        config.pathSpec?.[0]?.name === 'layout-props' &&
        config.pathSpec?.[1]?.name === 'lang' &&
        config.pathSpec?.[2]?.name === 'slug',
    );
    const element = routeConfig.elements[
      'layout:/layout-props/[lang]'
    ].renderer({
      routePath: '/layout-props/en/post-1',
      query: undefined,
    });
    expect(element.props.params).toEqual({ lang: 'en' });
    expect(element.props.children.type).toBe(Children);
  });

  it('layout renderer passes grouped parent slug props without child slug for static routes', async () => {
    const TestPage = () => null;
    const TestLayout = (_props: {
      children: ReactNode;
      params: { lang: string | undefined; section: string | undefined };
    }) => null;
    createPages(async ({ createPage, createLayout }) => [
      createLayout({
        render: 'static',
        path: '/(group)/layout-props/[lang]/[section]',
        component: TestLayout,
      }),
      createPage({
        render: 'static',
        path: '/(group)/layout-props/[lang]/[section]/[slug]',
        staticPaths: [['en', 'docs', 'post-1']] as const,
        component: TestPage,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    const routeConfig = configs.find(
      (config) =>
        config.type === 'route' &&
        config.pathSpec?.[0]?.name === 'layout-props' &&
        config.pathSpec?.[1]?.name === 'en' &&
        config.pathSpec?.[2]?.name === 'docs' &&
        config.pathSpec?.[3]?.name === 'post-1',
    );
    const element = routeConfig.elements[
      'layout:/(group)/layout-props/[lang=en]/[section=docs]'
    ].renderer({
      routePath: '/layout-props/en/docs/post-1',
      query: undefined,
    });
    expect(element.props.params).toEqual({ lang: 'en', section: 'docs' });
    expect(element.props.children.type).toBe(Children);
  });
});

describe('createPages search codec', () => {
  it('injects parsed props.search and 400s on a malformed query', async () => {
    type S = { page: number };
    const codec = {
      parse: (query: string): S => {
        const v = new URLSearchParams(query).get('page');
        if (v === 'bad') {
          throw new Error('invalid');
        }
        return { page: Number(v) || 1 };
      },
      serialize: (s: S) => `page=${s.page}`,
    } as const;
    createPages(async ({ createPage }) => [
      createPage({
        render: 'dynamic',
        path: '/search-test',
        component: () => null,
        unstable_searchCodec: codec,
      }),
    ]);
    const { getConfigs } = injectedFunctions();
    const configs = Array.from(await getConfigs()) as any[];
    const routeConfig = configs.find(
      (config) =>
        config.type === 'route' && config.pathSpec?.[0]?.name === 'search-test',
    );
    expect(routeConfig.searchCodec).toBe(codec);
    const pageEl = routeConfig.elements['page:/search-test'];
    // parsed search is injected from the query
    expect(
      pageEl.renderer({ routePath: '/search-test', query: 'page=2' }).props
        .search,
    ).toEqual({ page: 2 });
    // default search when there is no query
    expect(
      pageEl.renderer({ routePath: '/search-test', query: undefined }).props
        .search,
    ).toEqual({ page: 1 });
    // a thrown parse becomes a 400
    let thrown: unknown;
    try {
      pageEl.renderer({ routePath: '/search-test', query: 'page=bad' });
    } catch (e) {
      thrown = e;
    }
    expect((thrown as Response).status).toBe(400);
    // the original parse error is preserved as the cause
    expect((thrown as { cause?: Error }).cause?.message).toBe('invalid');
  });

  it('rejects unstable_searchCodec on a static route', async () => {
    const codec = {
      parse: () => ({}),
      serialize: () => '',
    } as const;
    createPages(
      async ({ createPage }) =>
        [
          createPage({
            render: 'static',
            path: '/static-search',
            component: () => null,
            unstable_searchCodec: codec,
          }),
        ] as never,
    );
    const { getConfigs } = injectedFunctions();
    await expect(getConfigs()).rejects.toThrow(/static route/);
  });
});

describe('getPathMappingWithoutGroups', () => {
  it('handles paths with pathless groups', () => {
    const pathSpec = parsePathWithSlug('/(foo)/bar');
    expect(getPathMappingWithoutGroupsForTest(pathSpec, '/bar')).toEqual({});
    expect(getPathMappingWithoutGroupsForTest(pathSpec, '/(foo)/bar')).toEqual(
      null,
    );
  });

  it('handles paths with pathless groups and groups', () => {
    const pathSpec = parsePathWithSlug('/(foo)/bar/[id]');
    expect(getPathMappingWithoutGroupsForTest(pathSpec, '/bar/123')).toEqual({
      id: '123',
    });
    expect(
      getPathMappingWithoutGroupsForTest(pathSpec, '/(foo)/bar/123'),
    ).toEqual(null);
    expect(
      getPathMappingWithoutGroupsForTest(pathSpec, '/(foo)/bar/[id]'),
    ).toEqual(null);
  });
});
