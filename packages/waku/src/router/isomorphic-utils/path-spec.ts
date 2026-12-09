type PathSpecItem =
  | { type: 'literal'; name: string }
  | { type: 'group'; name?: string; prefix?: string; suffix?: string }
  | { type: 'wildcard'; name?: string };
export type PathSpec = readonly PathSpecItem[];

const SLUG_PATTERN = /^(.*?)\[([^\]]+)\](.*)$/;

export function parsePathWithSlug(path: string): PathSpec {
  return path
    .split('/')
    .filter(Boolean)
    .map((name) => {
      const match = SLUG_PATTERN.exec(name);
      if (!match) {
        return { type: 'literal' as const, name };
      }
      const [, prefix, inner, suffix] = match;
      if (inner!.startsWith('...')) {
        if (prefix || suffix) {
          throw new Error(
            `A catch-all param cannot have a prefix or suffix: ${path}`,
          );
        }
        return {
          type: 'wildcard' as const,
          name: inner!.slice(3),
        };
      }
      return {
        type: 'group' as const,
        name: inner!,
        ...(prefix ? { prefix } : {}),
        ...(suffix ? { suffix } : {}),
      };
    });
}

export function parseExactPath(path: string): PathSpec {
  return path
    .split('/')
    .filter(Boolean)
    .map((name) => ({ type: 'literal', name }));
}

export function pathSpecAsString(pathSpec: PathSpec) {
  return (
    '/' +
    pathSpec
      .map((item) => {
        if (item.type === 'literal') {
          return item.name;
        } else if (item.type === 'group') {
          const prefix = item.prefix ?? '';
          const suffix = item.suffix ?? '';
          return `${prefix}[${item.name}]${suffix}`;
        } else {
          return `[...${item.name}]`;
        }
      })
      .join('/')
  );
}

const matchSpecSegment = (
  spec: Exclude<PathSpecItem, { type: 'wildcard' }>,
  segment: string | undefined,
  mapping: Record<string, string | string[]>,
): boolean => {
  if (spec.type === 'literal') {
    return spec.name === segment;
  }
  if (segment === undefined) {
    return false;
  }
  const prefix = spec.prefix ?? '';
  const suffix = spec.suffix ?? '';
  if (prefix || suffix) {
    if (!segment.startsWith(prefix) || !segment.endsWith(suffix)) {
      return false;
    }
    const value = segment.slice(
      prefix.length,
      suffix ? -suffix.length : undefined,
    );
    if (!value) {
      return false;
    }
    if (spec.name) {
      mapping[spec.name] = value;
    }
  } else if (spec.name) {
    mapping[spec.name] = segment;
  }
  return true;
};

/**
 * Decodes each segment of a URL path once, so `%2F` stays inside its segment.
 * Returns null for malformed percent-encoding.
 */
export function decodePathSegments(
  segments: readonly string[],
): string[] | null {
  try {
    return segments.map((segment) => decodeURIComponent(segment));
  } catch {
    return null;
  }
}

/**
 * The URL path of a route whose segments are all literal: each literal is
 * text, encoded here as a path segment.
 */
export function literalPathSpecToUrlPath(pathSpec: PathSpec): string {
  return (
    '/' +
    pathSpec
      .map((item) => {
        if (item.type !== 'literal') {
          throw new Error('Path spec is not literal');
        }
        return encodeURIComponent(item.name);
      })
      .join('/')
  );
}

/**
 * Re-encodes each segment of a URL path the way `literalPathSpecToUrlPath`
 * does, so two encodings of the same path compare equal. Returns null for
 * malformed percent-encoding.
 */
export function normalizeUrlPath(urlPath: string): string | null {
  const segments = decodePathSegments(urlPath.split('/'));
  return (
    segments && segments.map((segment) => encodeURIComponent(segment)).join('/')
  );
}

/**
 * The file name a static server looks up for a URL path: it decodes the URL
 * before reading the file system.
 */
export function urlPathToFileName(urlPath: string): string {
  const segments = decodePathSegments(urlPath.split('/'));
  if (!segments) {
    throw new Error('Malformed URL path: ' + urlPath);
  }
  return segments.join('/');
}

/**
 * Matches a URL path against a path spec. Each segment of `pathname` is decoded
 * once before matching, so literals compare as text and params are decoded.
 */
export function getPathMapping(
  pathSpec: PathSpec,
  pathname: string,
): Record<string, string | string[]> | null {
  if (!pathname.startsWith('/')) {
    return null;
  }
  const encoded = pathname === '/' ? [] : pathname.slice(1).split('/');
  if (encoded.includes('')) {
    return null;
  }
  const actual = decodePathSegments(encoded);
  if (!actual) {
    return null;
  }
  if (pathSpec.length > actual.length) {
    const wildcardIndex = pathSpec.findIndex(
      (spec) => spec.type === 'wildcard',
    );
    if (wildcardIndex === -1) {
      return null;
    }
    const isTerminalWildcard = wildcardIndex === pathSpec.length - 1;
    if (isTerminalWildcard) {
      // Terminal wildcards only pass through with zero actual segments
      // (handled by the root-wildcard special case below)
      if (actual.length > 0) {
        return null;
      }
    } else if (actual.length < pathSpec.length - 1) {
      // Non-terminal wildcards can match zero segments; just need enough
      // actual segments for every non-wildcard spec in the pathSpec
      return null;
    }
  }
  const mapping: Record<string, string | string[]> = {};
  let wildcardStartIndex = -1;
  for (let i = 0; i < pathSpec.length; i++) {
    const spec = pathSpec[i]!;
    if (spec.type === 'wildcard') {
      wildcardStartIndex = i;
      break;
    }
    if (!matchSpecSegment(spec, actual[i], mapping)) {
      return null;
    }
  }
  if (wildcardStartIndex === -1) {
    if (pathSpec.length !== actual.length) {
      return null;
    }
    return mapping;
  }

  if (wildcardStartIndex === 0 && actual.length === 0) {
    const wildcardName = pathSpec[wildcardStartIndex]!.name;
    if (wildcardName) {
      mapping[wildcardName] = [];
    }
    return mapping;
  }

  let wildcardEndIndex = -1;
  for (let i = 0; i < pathSpec.length; i++) {
    const spec = pathSpec[pathSpec.length - i - 1]!;
    if (spec.type === 'wildcard') {
      wildcardEndIndex = actual.length - i - 1;
      break;
    }
    if (!matchSpecSegment(spec, actual[actual.length - i - 1], mapping)) {
      return null;
    }
  }
  const wildcardName = pathSpec[wildcardStartIndex]!.name;
  if (wildcardName) {
    mapping[wildcardName] = actual.slice(
      wildcardStartIndex,
      wildcardEndIndex + 1,
    );
  }
  return mapping;
}

const escapeRegExp = (s: string) => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

export function pathSpecToRegExpSource(pathSpec: PathSpec) {
  const parts = pathSpec.map((item) => {
    if (item.type === 'literal') {
      return escapeRegExp(item.name);
    } else if (item.type === 'group') {
      const prefix = escapeRegExp(item.prefix ?? '');
      const suffix = escapeRegExp(item.suffix ?? '');
      return `${prefix}([^/]+)${suffix}`;
    } else {
      return `(.*)`;
    }
  });
  return `^/${parts.join('/')}$`;
}
