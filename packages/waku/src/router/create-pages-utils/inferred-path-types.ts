import type { SearchCodecsConfig } from '../base-types.js';
import type { PathWithoutSlug } from '../create-pages.js';
import type { RouteProps } from '../isomorphic-utils/route-path.js';
import type { SearchCodec } from '../isomorphic-utils/search-codec.js';
import type { Join, Prettify, ReplaceAll, Split } from './util-types.js';

type ReadOnlyStringTupleList = readonly (readonly string[])[];

type StaticSlugPage = {
  path: string;
  render: 'static';
  staticPaths: readonly string[] | ReadOnlyStringTupleList;
};

type DynamicPage = {
  path: string;
  render: 'dynamic';
};

type ExactPathValue<Page> = Page[Extract<keyof Page, 'exactPath'>];

type IsExactPathPage<Page> =
  true extends ExactPathValue<Page>
    ? [ExactPathValue<Page>] extends [true | undefined]
      ? true
      : false
    : false;

type IsPageWithSlug<Page extends AnyPage> = Page extends {
  path: infer P extends string;
}
  ? StripRouteGroups<P> extends PathWithoutSlug<StripRouteGroups<P>>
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

/**
 * Entry point to ReplaceHelper that Splits the path to start and Joins the final result.
 * This also loops over each possible StaticPathSet for when staticPaths is a string[][].
 * The looping is done by `StaticPathSet extends unknown`.
 */
type ReplaceTupleStaticPaths<
  Path extends string,
  StaticPathSet extends readonly string[],
> = StaticPathSet extends unknown
  ? Join<ReplaceHelper<Split<Path, '/'>, StaticPathSet>, '/'>
  : never;

type StripRouteGroupsInner<
  Path extends string,
  Prefix extends string = '',
> = string extends Path
  ? `${Prefix}/${string}`
  : Path extends `${infer Segment}/${infer Rest}`
    ? StripRouteGroupsInner<
        Rest,
        Segment extends '' | `(${string})` ? Prefix : `${Prefix}/${Segment}`
      >
    : Path extends '' | `(${string})`
      ? Prefix extends ''
        ? '/'
        : Prefix
      : `${Prefix}/${Path}`;

/**
 * Removes pathless route group segments `(group)` from a route path type.
 * Mirrors runtime `getGrouplessPath`: `/(group)/foo` -> `/foo`, `/(group)` -> `/`.
 */
export type StripRouteGroups<Path extends string> = string extends Path
  ? string
  : Path extends unknown
    ? StripRouteGroupsInner<Path>
    : never;

/** staticPaths could be a string or a string[][]. This type acts as an if else to handle each type of staticPaths. */
type CollectPathsForStaticSlugPage<Page extends StaticSlugPage> = Page extends {
  path: infer Path extends string;
  render: 'static';
  staticPaths: infer StaticPaths extends
    readonly string[] | ReadOnlyStringTupleList;
}
  ? StaticPaths extends readonly string[]
    ? ReplaceSlugSet<StripRouteGroups<Path>, StaticPaths[number]>
    : StaticPaths extends ReadOnlyStringTupleList
      ? ReplaceTupleStaticPaths<StripRouteGroups<Path>, StaticPaths[number]>
      : never
  : never;

/** Simply replace all slugs with any string for dynamic pages.*/
type CollectPathsForDynamicSlugPage<Page extends DynamicPage> = Page extends {
  path: infer Path extends string;
}
  ? ReplaceAll<StripRouteGroups<Path>, `[${string}]`, string>
  : never;

/**
 * CollectPaths takes each page of type AnyPage and maps over them to get the paths for that page.
 *
 * You can consider this the entry point to each of the page => path mappings.
 *
 * - Pages with `exactPath` will return the path as is.
 * - Pages with no slugs will return the path as is (with route groups stripped).
 * - Static pages with slugs will return the path with the slugs replaced with the staticPaths.
 * - Dynamic pages with slugs will return the path with the slugs replaced with any string.
 *   (e.g., `/[slug]` => `/${string}`)
 */
type CollectPaths<EachPage extends AnyPage> = EachPage extends unknown
  ? IsExactPathPage<EachPage> extends true
    ? StripRouteGroups<EachPage['path']>
    : IsPageWithSlug<EachPage> extends true
      ? EachPage extends StaticSlugPage
        ? CollectPathsForStaticSlugPage<EachPage>
        : EachPage extends DynamicPage
          ? CollectPathsForDynamicSlugPage<EachPage>
          : never
      : StripRouteGroups<EachPage['path']>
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

type UnwrapPages<Config> = Config extends {
  pages: { DO_NOT_USE_pages: infer Page };
}
  ? Page
  : Config extends { pages: infer Page }
    ? Page
    : never;

type PagePublicPath<Page> = Page extends { path: infer Path extends string }
  ? StripRouteGroups<Path>
  : never;

/** Paths with slugs as string literals */
export type PagePath<Config> = PagePublicPath<UnwrapPages<Config>>;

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
export type PageExactPath<Config, Path extends string> = ExactPathMode<
  UnwrapPages<Config> extends infer Page
    ? Page extends unknown
      ? Path extends PagePublicPath<Page>
        ? Page
        : never
      : never
    : never
>;

/** Layout paths with slugs as string literals */
export type LayoutPath<Config> = Config extends {
  layouts: { path: infer Path extends string };
}
  ? StripRouteGroups<Path>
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
> = ExactPath extends true ? {} : Prettify<SlugTypes<StripRouteGroups<Path>>>;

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

type DynamicPageUnder<Page, RawLayoutPath extends string> = Page extends {
  path:
    | RawLayoutPath
    | `${RawLayoutPath extends '/' ? '' : RawLayoutPath}/${string}`;
  render: infer Render;
}
  ? 'dynamic' extends Render
    ? Page
    : never
  : never;

type LayoutsAtPath<Layout, Path extends string> = Layout extends {
  path: infer LayoutPath extends string;
}
  ? StripRouteGroups<LayoutPath> extends StripRouteGroups<Path>
    ? Layout
    : never
  : never;

type HasDynamicDescendant<Layout, Pages> = Layout extends {
  path: infer RawLayoutPath extends string;
}
  ? true extends IsSharedLayout<Layout>
    ? [DynamicPageUnder<Pages, RawLayoutPath>] extends [never]
      ? false
      : true
    : false
  : false;

/**
 * Route params of a registered layout: possibly `undefined` when it may be
 * static without `staticPaths` and a page under it may be dynamic.
 */
export type LayoutParams<Config, Path extends string> = Config extends {
  layouts: infer Layout;
}
  ? [UnwrapPages<Config>] extends [never]
    ? RouteParams<Path>
    : true extends HasDynamicDescendant<
          LayoutsAtPath<Layout, Path>,
          UnwrapPages<Config>
        >
      ? SharedLayoutParams<Path>
      : RouteParams<Path>
  : RouteParams<Path>;

/** Context object passed to API route handlers with typed route parameters. */
export interface ApiContext<Path extends string> {
  readonly params: Prettify<SlugTypes<Path>>;
}

/** The typed `search` for a route path, or `never` if none. */
export type RouteSearch<Path extends string> =
  StripRouteGroups<Path> extends infer Key
    ? Key extends keyof SearchCodecsConfig
      ? SearchCodecsConfig[Key] extends SearchCodec<infer Search>
        ? Search
        : never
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
      ? StripRouteGroups<Path>
      : never
  ]: Page extends { unstable_searchCodec: infer Codec } ? Codec : never;
};

/** A `search` prop, present only when the route has a search codec. */
type SearchProps<Path extends string> = [RouteSearch<Path>] extends [never]
  ? {}
  : { search: RouteSearch<Path> };

export type PropsForPages<
  Path extends string,
  ExactPath extends boolean | undefined = undefined,
> = Prettify<
  Omit<
    RouteProps<
      ExactPath extends true
        ? StripRouteGroups<Path>
        : ReplaceAll<StripRouteGroups<Path>, `[${string}]`, string>
    >,
    'hash'
  > &
    (ExactPath extends true ? {} : SlugTypes<StripRouteGroups<Path>>) &
    SearchProps<Path>
>;

type GetResponseType<Response extends { render: string }> =
  Response extends unknown
    ? string extends Response['render']
      ? { render: 'dynamic' } & Pick<
          Response,
          Extract<keyof Response, 'exactPath'>
        >
      : Response
    : never;

/**
 * Helper used for generation of types with fs-router for
 * collecting the type of the getConfig function response and
 * falling back to {render: 'dynamic'} if inference fails.
 */
export type GetConfigResponse<
  Fn extends () => Promise<{ render: string }> | { render: string },
> =
  ReturnType<Fn> extends { render: string }
    ? GetResponseType<ReturnType<Fn>>
    : GetResponseType<Awaited<ReturnType<Fn>>>;
