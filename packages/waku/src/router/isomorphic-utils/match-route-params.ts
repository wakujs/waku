import type { RouteParams } from '../create-pages-utils/inferred-path-types.js';
import type { MaybeExactPath, PathPattern } from './build-route-href.js';
import {
  getPathMapping,
  parseExactPath,
  parsePathWithSlug,
} from './path-spec.js';
import { getGrouplessPath } from './route-path.js';

/**
 * Match a concrete pathname against a route path and return its params, or
 * null when the pathname does not match. This is the inverse of href construction:
 * route groups are stripped, and the matcher decodes each segment once. The pathname must be the encoded form stored
 * by the router (e.g. useRouter().path); a pre-decoded path would double-decode
 * values containing "%". Malformed percent-encoding yields null rather than
 * throwing, since this runs during render. Catch-all matching follows the
 * router: a prefixed terminal catch-all (/docs/[...path]) does not match its
 * base (/docs), while a root catch-all (/[...path]) matches / as { path: [] }.
 * With `exactPath`, the path is matched literally and has no params.
 */
export function matchRouteParams<Path extends PathPattern>(
  path: Path,
  pathname: string,
  options: { exactPath: true },
): RouteParams<Path, true> | null;
export function matchRouteParams<
  Path extends PathPattern,
  ExactPath extends boolean | undefined = undefined,
>(
  path: Path,
  pathname: string,
  options?: { exactPath?: ExactPath },
): RouteParams<Path, MaybeExactPath<ExactPath>> | null;
export function matchRouteParams(
  path: string,
  pathname: string,
  options?: { exactPath?: boolean | undefined },
): Record<string, string | string[]> | null {
  const parse = options?.exactPath ? parseExactPath : parsePathWithSlug;
  const pathSpec = parse(getGrouplessPath(path));
  // getPathMapping decodes each segment once, and malformed percent-encoding
  // does not match.
  return getPathMapping(pathSpec, pathname);
}
