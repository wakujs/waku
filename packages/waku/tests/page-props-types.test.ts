import { expectType } from 'ts-expect';
import type { TypeEqual } from 'ts-expect';
import { describe, expect, it } from 'vitest';
import type { PageProps } from '../src/router/base-types.js';
import type {
  GetConfigResponse,
  PageExactPath,
  PageRender,
  PathsForPages,
  PropsForPages,
} from '../src/router/create-pages-utils/inferred-path-types.js';

// In this suite CreatePagesConfig is not augmented, so PagePath resolves to
// never and PageProps falls back to accepting any string (the pre-codegen
// bootstrap behavior). Rejection of unknown routes after codegen is proven in
// the augmented fs-router fixture (page-props-typing.ts).
describe('PageProps route constraint', () => {
  it('accepts any string before codegen and types its props', () => {
    type Props = PageProps<'/made/up/[foo]'>;
    expectType<TypeEqual<Props['params'], { foo: string }>>(true);
    expectType<TypeEqual<Props['path'], `/made/up/${string}`>>(true);
    expectType<TypeEqual<Props['query'], string | undefined>>(true);
    const props: Props = {
      path: '/made/up/x',
      query: '',
      params: { foo: 'x' },
    };
    expectType<Props>({ path: '/made/up/x', params: { foo: 'x' } });
    expect(props.params.foo).toBe('x');
  });
});

describe('PropsForPages path', () => {
  it('types the path as the URL pathname', () => {
    expectType<TypeEqual<PropsForPages<'/about'>['path'], '/about'>>(true);
    expectType<
      TypeEqual<
        PropsForPages<'/blog/[slug]/edit'>['path'],
        `/blog/${string}/edit`
      >
    >(true);
    expectType<TypeEqual<PropsForPages<'/caf\u00e9'>['path'], string>>(true);
    expectType<TypeEqual<PropsForPages<'/a b/[slug]'>['path'], string>>(true);
    expectType<
      TypeEqual<
        PropsForPages<'/products/[caf\u00e9]/edit'>['path'],
        `/products/${string}/edit`
      >
    >(true);
  });
});

describe('PageExactPath', () => {
  type Config = {
    pages:
      | { path: '/exact/[slug]'; render: 'static'; exactPath: true }
      | { path: '/maybe/[slug]'; render: 'dynamic'; exactPath: boolean }
      | { path: '/blog/[slug]'; render: 'dynamic' };
  };
  type Props<Path extends string> = PropsForPages<
    Path,
    PageExactPath<Config, Path>
  >;
  it('drops params from a page that is or may be exact', () => {
    type HasSlug<Path extends string> =
      'slug' extends keyof Props<Path>['params'] ? true : false;
    expectType<TypeEqual<HasSlug<'/exact/[slug]'>, false>>(true);
    expectType<TypeEqual<HasSlug<'/maybe/[slug]'>, false>>(true);
    expectType<TypeEqual<HasSlug<'/exact/[slug]' | '/blog/[slug]'>, false>>(
      true,
    );
    expectType<TypeEqual<Props<'/blog/[slug]'>['params']['slug'], string>>(
      true,
    );
  });
  it('keeps exactPath from a getConfig without as const', () => {
    type GetConfig = () => { render: string; exactPath: boolean };
    type WidenedConfig = {
      pages: { path: '/exact/[slug]' } & GetConfigResponse<GetConfig>;
    };
    expectType<
      TypeEqual<PageExactPath<WidenedConfig, '/exact/[slug]'>, boolean>
    >(true);
  });
  it('keeps exactPath from a getConfig that returns either config', () => {
    type GetConfig = () =>
      | { readonly render: 'dynamic'; readonly exactPath: true }
      | { render: string };
    type MixedConfig = {
      pages: { path: '/blog/[slug]' } & GetConfigResponse<GetConfig>;
    };
    expectType<TypeEqual<PageExactPath<MixedConfig, '/blog/[slug]'>, boolean>>(
      true,
    );
  });
  it('treats a path with no page as not exact', () => {
    expectType<TypeEqual<PageExactPath<{ pages: never }, '/a'>, false>>(true);
  });
});

describe('PageRender', () => {
  type Config = {
    pages:
      | { path: '/static'; render: 'static' }
      | { path: '/dynamic'; render: 'dynamic' };
  };
  type Props<Path extends string> = PropsForPages<
    Path,
    PageExactPath<Config, Path>,
    PageRender<Config, Path>
  >;
  it('types query by the render mode of the page', () => {
    expectType<TypeEqual<Props<'/dynamic'>['query'], string>>(true);
    expectType<'query' extends keyof Props<'/static'> ? false : true>(true);
    expectType<
      TypeEqual<Props<'/static' | '/dynamic'>['query'], string | undefined>
    >(true);
  });
  it('treats a getConfig without as const as either render mode', () => {
    type GetConfig = () => { render: string };
    type Page = { path: '/blog/[slug]' } & GetConfigResponse<GetConfig>;
    type WidenedConfig = { pages: Page };
    expectType<
      TypeEqual<PageRender<WidenedConfig, '/blog/[slug]'>, 'static' | 'dynamic'>
    >(true);
    expectType<TypeEqual<PathsForPages<Page>, `/blog/${string}`>>(true);
  });
  it('has no render mode for a path with no page', () => {
    expectType<TypeEqual<PageRender<{ pages: never }, '/a'>, undefined>>(true);
  });
});
