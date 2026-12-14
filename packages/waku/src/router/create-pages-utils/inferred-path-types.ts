import type { SearchCodecsConfig } from '../base-types.js';
import type { PathWithoutSlug } from '../create-pages.js';
import type { SearchCodec } from '../isomorphic-utils/search-codec.js';
import type { Join, Prettify, ReplaceAll, Split } from './util-types.js';

type ReadOnlyStringTupleList = readonly (readonly string[])[];

type StaticSlugPage = {
  path: string;
  render: 'static';
  staticPaths: readonly string[] | ReadOnlyStringTupleList;
};

type ExactPathValue<Page> = Page[Extract<keyof Page, 'exactPath'>];

type IsExactPathPage<Page> =
  true extends ExactPathValue<Page>
    ? [ExactPathValue<Page>] extends [true | undefined]
      ? true
      : false
    : false;

type IsPageWithSlug<Page extends AnyPage> = Page extends {
  path: infer P;
}
  ? P extends PathWithoutSlug<P>
    ? false
    : true
  : never;

/** Used to replace a single slug param [mySlug] with a union of possible slugs 'foo' | 'bar' */
type ReplaceSlugSet<
  Path extends string,
  Slugs extends string,
> = Slugs extends unknown ? ReplaceAll<Path, `[${string}]`, Slugs> : never;

/**
 * This will replace slugs in the path with each entry to a string[][] passed to staticPaths.
 *
 * For example, if the path is `/foo/[...slug]` and the staticPaths is [['a', 'b'], ['c']],
 * the result will be `/foo/a/b` | `/foo/c`.
 *
 * And if the path is `/foo/[slug1]/[slug2]` and the staticPaths is [['a', 'b'], ['c', 'd']],
 * the result will be `/foo/a/b` | `/foo/c/d`.
 */
type ReplaceHelper<
  SplitPath extends readonly string[],
  StaticSlugs extends readonly string[],
  // SlugCountArr is a counter for the number of slugs added to result so far
  SlugCountArr extends null[] = [],
  Result extends string[] = [],
> = SplitPath extends [
  infer PathPart extends string,
  ...infer Rest extends string[],
]
  ? PathPart extends `[...${string}]`
    ? [...Result, ...StaticSlugs] // Wildcard always comes last
    : PathPart extends `[${string}]`
      ? ReplaceHelper<
          Rest,
          StaticSlugs,
          [...SlugCountArr, null],
          [...Result, StaticSlugs[SlugCountArr['length']]]
        >
      : PathPart extends `${infer Prefix}[${string}]${infer Suffix}`
        ? ReplaceHelper<
            Rest,
            StaticSlugs,
            [...SlugCountArr, null],
            [
              ...Result,
              `${Prefix}${StaticSlugs[SlugCountArr['length']]}${Suffix}`,
            ]
          >
        : ReplaceHelper<Rest, StaticSlugs, SlugCountArr, [...Result, PathPart]>
  : Result;

type ReplaceTupleStaticPaths<
  Path extends string,
  StaticPathSet extends readonly string[],
> = StaticPathSet extends unknown
  ? Join<
      ReplaceHelper<Split<Path, '/'>, StaticPathSet>,
      '/'
    > extends infer Joined
    ? Joined extends ''
      ? '/'
      : Joined
    : never
  : never;

export type NormalizePath<
  Path extends string,
  Prefix extends string | undefined = undefined,
> = string extends Path
  ? Prefix extends string
    ? `${Prefix}/${string}`
    : string
  : Path extends `${infer Segment}/${infer Rest}`
    ? NormalizePath<
        Rest,
        Segment extends '' | `(${string}`
          ? Prefix extends string
            ? Prefix
            : ''
          : `${Prefix extends string ? Prefix : ''}/${Segment}`
      >
    : Path extends '' | `(${string}`
      ? Prefix extends '' | undefined
        ? '/'
        : Prefix
      : `${Prefix extends string ? Prefix : ''}/${Path}`;

/** staticPaths could be a string or a string[][]. This type acts as an if else to handle each type of staticPaths. */
type CollectPathsForStaticSlugPage<Page extends StaticSlugPage> = Page extends {
  path: infer Path extends string;
  render: 'static';
  staticPaths: infer StaticPaths extends
    readonly string[] | ReadOnlyStringTupleList;
}
  ? StaticPaths extends readonly string[]
    ? ReplaceSlugSet<NormalizePath<Path>, StaticPaths[number]>
    : StaticPaths extends ReadOnlyStringTupleList
      ? ReplaceTupleStaticPaths<NormalizePath<Path>, StaticPaths[number]>
      : never
  : never;

/** Simply replace all slugs with any string for dynamic pages.*/
type CollectPathsForDynamicSlugPage<Page extends AnyPage> = Page extends {
  path: infer Path extends string;
}
  ? ReplaceAll<NormalizePath<Path>, `[${string}]`, string>
  : never;

type CollectPaths<EachPage extends AnyPage> = EachPage extends unknown
  ? IsExactPathPage<EachPage> extends true
    ? NormalizePath<EachPage['path']>
    : IsPageWithSlug<EachPage> extends true
      ? EachPage extends StaticSlugPage
        ? CollectPathsForStaticSlugPage<EachPage>
        : 'dynamic' extends EachPage['render']
          ? CollectPathsForDynamicSlugPage<EachPage>
          : never
      : NormalizePath<EachPage['path']>
  : never;

/** Generic type that represents any page. This is used to infer the return type of createPages. */
export type AnyPage = {
  path: string;
  render: 'static' | 'dynamic';
  staticPaths?: readonly string[] | readonly (readonly string[])[];
};

/**
 * PathsForPages will take the response of createPages and return the paths for all user defined pages.
 *
 * @example
 * const pages = createPages(async ({ createPage }) => [
 *   createPage({
 *     render: 'static',
 *     path: '/foo',
 *     component: Foo,
 *   }),
 *   createPage({
 *     render: 'static',
 *     path: '/bar',
 *     component: Bar,
 *   }),
 * ]);
 *
 * type MyPaths = PathsForPages<typeof pages>;
 * // type MyPaths = '/foo' | '/bar';
 */
export type PathsForPages<
  PagesResult extends { DO_NOT_USE_pages: AnyPage } | AnyPage,
> = PagesResult extends { DO_NOT_USE_pages: AnyPage }
  ? CollectPaths<PagesResult['DO_NOT_USE_pages']> extends never
    ? string
    : CollectPaths<PagesResult['DO_NOT_USE_pages']>
  : PagesResult extends AnyPage
    ? CollectPaths<PagesResult> extends never
      ? string
      : CollectPaths<PagesResult>
    : never;

type _GetSlugs<
  Route extends string,
  SplitRoute extends string[] = Split<Route, '/'>,
  Result extends string[] = [],
> = SplitRoute extends []
  ? Result
  : SplitRoute extends [`${infer MaybeSlug}`, ...infer Rest extends string[]]
    ? MaybeSlug extends `${string}[${infer Slug}]${string}`
      ? _GetSlugs<Route, Rest, [...Result, Slug]>
      : _GetSlugs<Route, Rest, Result>
    : Result;

export type GetSlugs<Route extends string> = _GetSlugs<Route>;

/** Paths with slugs as string literals */
export type PagePath<Config> = Config extends {
  pages: { path: infer Path };
}
  ? Path
  : never;

type ExactPathMode<Page> = [Page] extends [never]
  ? false
  : Page extends unknown
    ? true extends ExactPathValue<Page>
      ? IsExactPathPage<Page> extends true
        ? true
        : boolean
      : false
    : never;

/** Whether the page at a path is exact: true, false or boolean */
export type PageExactPath<Config, Path extends string> = Config extends {
  pages: infer Page;
}
  ? ExactPathMode<Extract<Page, { path: Path }>>
  : false;

type RenderMode<Page> = [Page] extends [never]
  ? undefined
  : Page extends { render: infer Render }
    ? Render
    : undefined;

/** The render mode of the page at a path, `undefined` when there is no page */
export type PageRender<Config, Path extends string> = Config extends {
  pages: infer Page;
}
  ? RenderMode<Extract<Page, { path: Path }>>
  : undefined;

/** Layout paths with slugs as string literals */
export type LayoutPath<Config> = Config extends {
  layouts: { path: infer Path };
}
  ? Path
  : never;

type IndividualSlugType<Slug extends string> = Slug extends `...${string}`
  ? string[]
  : string;

type CleanWildcard<Slug extends string> = Slug extends `...${infer Wildcard}`
  ? Wildcard
  : Slug;

type SlugTypes<Path extends string> =
  GetSlugs<Path> extends string[]
    ? {
        [
          Slug in GetSlugs<Path>[number] as CleanWildcard<Slug>
        ]: IndividualSlugType<Slug>;
      }
    : never;

/** Extracts route parameters from a route path. An exact path has none. */
export type RouteParams<
  Path extends string,
  ExactPath extends boolean | undefined = undefined,
> = ExactPath extends true ? {} : Prettify<SlugTypes<Path>>;

/** Route params of a static layout that dynamic pages may share. */
export type SharedLayoutParams<Path extends string> = {
  [Key in keyof RouteParams<Path>]: RouteParams<Path>[Key] | undefined;
};

type IsSharedLayout<Layout> = Layout extends { staticPaths: object }
  ? false
  : Layout extends { render: infer Render }
    ? 'static' extends Render
      ? true
      : false
    : true;

type DynamicPageUnder<Page, Path extends string> = Page extends {
  path: Path | `${Path}/${string}`;
  render: infer Render;
}
  ? 'dynamic' extends Render
    ? Page
    : never
  : never;

/**
 * Route params of a registered layout: possibly `undefined` when it may be
 * static without `staticPaths` and a page under it may be dynamic.
 */
export type LayoutParams<Config, Path extends string> = Config extends {
  layouts: infer Layout;
  pages: infer Page;
}
  ? true extends IsSharedLayout<Extract<Layout, { path: Path }>>
    ? [DynamicPageUnder<Page, Path>] extends [never]
      ? RouteParams<Path>
      : SharedLayoutParams<Path>
    : RouteParams<Path>
  : RouteParams<Path>;

/** Context object passed to API route handlers with typed route parameters. */
export interface ApiContext<Path extends string> {
  readonly params: RouteParams<Path>;
}

/** The typed `search` for a route path, or `never` if none. */
export type RouteSearch<Path extends string> =
  Path extends keyof SearchCodecsConfig
    ? SearchCodecsConfig[Path] extends SearchCodec<infer Search>
      ? Search
      : never
    : never;

/**
 * Builds the `SearchCodecsConfig` augmentation from a `Page` union: maps each
 * page that declared `unstable_searchCodec` in getConfig to its codec, keyed by
 * path. Used by the fs-router typegen.
 */
export type SearchCodecsForPages<Pages> = {
  [
    Page in Extract<Pages, { unstable_searchCodec: unknown }> as Page extends {
      path: infer Path extends string;
    }
      ? Path
      : never
  ]: Page extends { unstable_searchCodec: infer Codec } ? Codec : never;
};

/** A `search` prop, present only when the route has a search codec. */
type SearchProps<Path extends string> = [RouteSearch<Path>] extends [never]
  ? {}
  : { search: RouteSearch<Path> };

type Chars<
  Text extends string,
  Found = never,
> = Text extends `${infer Char}${infer Rest}`
  ? Chars<Rest, Found | Char>
  : Found;

// The characters that `encodePath` keeps as written.
type PathChar =
  Chars<"!$&'()*+,-./0123456789:;=@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_abcdefghijklmnopqrstuvwxyz|~">;

type IsSpelledAsUrl<Path extends string> = string extends Path
  ? true
  : Path extends `${infer Char}${infer Rest}`
    ? Char extends PathChar
      ? IsSpelledAsUrl<Rest>
      : false
    : true;

// The `path` prop is the URL pathname, which spells `/a b` as `/a%20b`.
type PathProp<Path extends string> = Path extends unknown
  ? IsSpelledAsUrl<ReplaceAll<Path, `[${string}]`, ''>> extends true
    ? ReplaceAll<Path, `[${string}]`, string>
    : string
  : never;

// `query` is optional when the render mode is unknown or may be either.
export type PropsForPages<
  Path extends string,
  ExactPath extends boolean | undefined = undefined,
  Render extends string | undefined = undefined,
> = Prettify<
  {
    path: PathProp<NormalizePath<Path>>;
    params: RouteParams<Path, ExactPath>;
  } & ([Render] extends ['dynamic']
    ? { query: string }
    : [Render] extends ['static']
      ? {}
      : { query?: string }) &
    SearchProps<Path>
>;

type GetResponseType<Response extends { render: string }> =
  Response extends unknown
    ? string extends Response['render']
      ? { render: 'static' | 'dynamic' } & Pick<
          Response,
          Extract<keyof Response, 'exactPath'>
        >
      : Response
    : never;

/**
 * Helper used for generation of types with fs-router for
 * collecting the type of the getConfig function response and
 * falling back to `{ render: 'static' | 'dynamic' }` if inference fails.
 */
export type GetConfigResponse<
  Fn extends () => Promise<{ render: string }> | { render: string },
> =
  ReturnType<Fn> extends { render: string }
    ? GetResponseType<ReturnType<Fn>>
    : GetResponseType<Awaited<ReturnType<Fn>>>;
