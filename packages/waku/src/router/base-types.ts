import type { ReactNode } from 'react';
import type {
  LayoutParams,
  LayoutPath,
  PageExactPath,
  PagePath,
  PageRender,
  PropsForPages,
} from './create-pages-utils/inferred-path-types.js';

// PathsForPages collects the paths from the `createPages` result type
// GetConfigResponse is a helper for generating types with fs-router
export type {
  ApiContext,
  PathsForPages,
  GetConfigResponse,
  SearchCodecsForPages,
} from './create-pages-utils/inferred-path-types.js';
export type { SearchCodec as Unstable_SearchCodec } from './isomorphic-utils/search-codec.js';
export { createRouteHref as unstable_createRouteHref } from './href-factory.js';

export interface RouteConfig {
  // routes to be overridden by users
}

/**
 * Route metadata used by page, layout, and constructed-href types.
 *
 * The file-system router augments this from generated metadata. Manual
 * augmentations must not refer to a `createPages` result because it includes
 * component types and can create circular inference.
 */
export interface CreatePagesConfig {}

export interface SearchCodecsConfig {
  // route path -> search codec, to be overridden by users (or fs-router typegen)
}

/**
 * Props for pages when using `createPages`. Route params arrive in `params`,
 * which is empty for a path without params and for an exact path. A dynamic
 * page gets `query` without the leading `?`, empty when the URL has none; a
 * static page gets no `query`. The type follows the page's registered render
 * mode, and `query` is optional when that mode is unknown.
 */
export type PageProps<
  Path extends ([PagePath<CreatePagesConfig>] extends [never]
    ? string
    : PagePath<CreatePagesConfig>),
> = PropsForPages<
  Path,
  PageExactPath<CreatePagesConfig, Path>,
  PageRender<CreatePagesConfig, Path>
>;

/**
 * Props for layouts when using `createPages`: `children` and the layout's own
 * route `params` (a layout receives neither `path`, `query`, nor `search` at
 * runtime). Validated against the generated layout paths, which can include
 * layout-only paths that have no co-located page. A static layout without
 * `staticPaths` above a dynamic page may get `undefined` values in `params`.
 */
export type LayoutProps<
  Path extends ([LayoutPath<CreatePagesConfig>] extends [never]
    ? string
    : LayoutPath<CreatePagesConfig>),
> = {
  children: ReactNode;
  params: LayoutParams<CreatePagesConfig, Path>;
};
