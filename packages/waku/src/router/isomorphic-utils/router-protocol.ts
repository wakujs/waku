import { encodePath } from './path-spec.js';
import {
  hasDotSegment,
  isRoutePath,
  pathnameToRoutePath,
} from './route-path.js';
import type { RouteProps } from './route-path.js';

/** Element-map key for `[pathname, query]` of the represented route. */
export const ROUTE_ID = 'ROUTE';

/** Whether the represented route content can be reused without a request. */
export const IS_STATIC_ID = 'IS_STATIC';

/** Whether the server provides a custom `/404` route. */
export const HAS404_ID = 'HAS404';

export const IS_ORIGIN_ID = 'IS_ORIGIN';

export const INTENT_ID = 'INTENT';

export type RouteIntentData =
  | { status: 404 }
  | { status: 303 | 307 | 308; location: string };

export const ACTION_LOCATION_HEADER = 'X-Waku-Action-Location';

export type RouteData = readonly [path: string, query: string];

/**
 * Returns the represented pathname and query with an empty hash, or `undefined`
 * without metadata. The route can differ from the request; cached and instant
 * paints also carry it, so this does not imply a fetch has settled.
 */
export function getRouteFromElements(
  elements: Record<string, unknown>,
): RouteProps | undefined {
  const routeData = elements[ROUTE_ID] as RouteData | undefined;
  return routeData
    ? { path: routeData[0], query: routeData[1], hash: '' }
    : undefined;
}

/**
 * Returns whether the represented route can be reused without a request. Its
 * sources must be immutable. Returns false without metadata; unrelated to
 * prerendering.
 */
export function isStaticFromElements(
  elements: Record<string, unknown>,
): boolean {
  return !!elements[IS_STATIC_ID];
}

/** Returns whether a custom `/404` route is available; false without metadata. */
export function has404FromElements(elements: Record<string, unknown>): boolean {
  return !!elements[HAS404_ID];
}

export function isMetaKey(key: string) {
  return (
    key === ROUTE_ID ||
    key === HAS404_ID ||
    key === IS_STATIC_ID ||
    key === INTENT_ID
  );
}

const ROUTE_SLOT_ID_PREFIX = 'route:';
const SLICE_SLOT_ID_PREFIX = 'slice:';

/** Returns `route:<path>` for a normalized pathname without query or hash. */
export function getRouteSlotId(path: string): string {
  return ROUTE_SLOT_ID_PREFIX + path;
}

/** Returns `slice:<id>` for both bundled and independently fetched slices. */
export function getSliceSlotId(id: string): string {
  return SLICE_SLOT_ID_PREFIX + id;
}

export function isRouteSlotId(slotId: string): boolean {
  return slotId.startsWith(ROUTE_SLOT_ID_PREFIX);
}

export function isSliceSlotId(slotId: string): boolean {
  return slotId.startsWith(SLICE_SLOT_ID_PREFIX);
}

const ROUTE_PREFIX = 'R';
const SLICE_PREFIX = 'S/';

/**
 * Encodes a normalized pathname for an RSC request; query and hash are separate.
 * Throws for paths without a leading `/`, with a trailing `/`, ending in
 * `/index.html`, or with a `.` or `..` segment once percent-decoded, except
 * that `/` itself is allowed.
 */
export function encodeRoutePath(routePath: string): string {
  if (!routePath.startsWith('/')) {
    throw new Error('Route path must start with `/`: ' + routePath);
  }
  if (routePath.length > 1 && routePath.endsWith('/')) {
    throw new Error('Route path must not end with `/`: ' + routePath);
  }
  if (routePath.endsWith('/index.html')) {
    throw new Error('Route path must not end with `/index.html`: ' + routePath);
  }
  if (hasDotSegment(routePath)) {
    throw new Error('Route path must not have a dot segment: ' + routePath);
  }
  if (routePath === '/') {
    return ROUTE_PREFIX + '/_root';
  }
  if (routePath.startsWith('/_')) {
    return ROUTE_PREFIX + '/__' + routePath.slice(2);
  }
  return ROUTE_PREFIX + routePath;
}

const encodeUnroutablePath = (pathname: string) =>
  hasDotSegment(pathname) ? ROUTE_PREFIX : ROUTE_PREFIX + pathname;

export function encodeRequestedRoutePath(pathname: string): string {
  return isRoutePath(pathname)
    ? encodeRoutePath(pathname)
    : encodeUnroutablePath(pathname);
}

export function parseRoutePath(rscPath: string): string | null {
  if (!rscPath.startsWith(ROUTE_PREFIX)) {
    return null;
  }
  const encoded = rscPath.slice(ROUTE_PREFIX.length);
  const routePath =
    encoded === '/_root'
      ? '/'
      : encoded.startsWith('/__')
        ? '/_' + encoded.slice(3)
        : encoded;
  return isRoutePath(routePath) && encodeRoutePath(routePath) === rscPath
    ? routePath
    : null;
}

/**
 * Decodes a route RSC input; throws unless it is what `encodeRoutePath`
 * returns for the decoded path.
 */
export function decodeRoutePath(rscPath: string): string {
  const routePath = parseRoutePath(rscPath);
  if (routePath === null) {
    throw new Error('rscPath is not an encoded route path: ' + rscPath);
  }
  return routePath;
}

export function normalizeQuery(query: string): string {
  return new URLSearchParams('?' + query).toString();
}

export function parseActionLocation(
  req: Request,
): { path: string; query: string } | null {
  const location = req.headers.get(ACTION_LOCATION_HEADER);
  if (!location?.startsWith('/') || location.includes('#')) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(location, req.url);
  } catch {
    return null;
  }
  if (url.origin !== new URL(req.url).origin) {
    return null;
  }
  const path = pathnameToRoutePath(url.pathname);
  return isRoutePath(path)
    ? { path, query: url.searchParams.toString() }
    : null;
}

/**
 * Encodes one independently requested slice, percent-encoding the ID the way
 * a browser encodes a URL path. Throws for an ID that a URL, a proxy or a
 * build would resolve to another path: one that starts with `/`, has a `.` or
 * `..` segment, or contains `//`, `?`, `#`, `%`, `^`, `|`, `\` or a control
 * character.
 */
export function encodeSliceId(sliceId: string): string {
  if (
    sliceId.startsWith('/') ||
    sliceId.includes('//') ||
    /[?#%^|\\]|\p{Cc}/u.test(sliceId) ||
    hasDotSegment(sliceId)
  ) {
    throw new Error('Invalid slice id: ' + sliceId);
  }
  return SLICE_PREFIX + encodePath(sliceId);
}

/**
 * Returns the slice ID of an RSC input, or `null` for another request kind and
 * for an input that `encodeSliceId` does not produce.
 */
export function decodeSliceId(rscPath: string): string | null {
  if (!rscPath.startsWith(SLICE_PREFIX)) {
    return null;
  }
  try {
    const sliceId = decodeURIComponent(rscPath.slice(SLICE_PREFIX.length));
    return encodeSliceId(sliceId) === rscPath ? sliceId : null;
  } catch {
    return null;
  }
}
