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

// The spelling a browser sends for path text, with `%` escaped too.
export function encodePath(text: string): string {
  return text.replace(/[\p{Cc} "#%<>?`{}]|\P{ASCII}+/gu, encodeURIComponent);
}

// A param value spelled as path text, with the separators in it escaped.
export function encodeParam(text: string): string {
  return encodePath(text).replace(/[/\\]/g, encodeURIComponent);
}

const decodeParam = (segment: string) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
};

// Static file servers decode the URL, so each segment must decode to a safe file name.
export function decodeFileName(fileName: string): string {
  return fileName
    .split('/')
    .map((segment) => {
      const decoded = decodeParam(segment);
      if (
        decoded === null ||
        /[/\\]|\p{Cc}/u.test(decoded) ||
        decoded === '.' ||
        decoded === '..'
      ) {
        throw new Error('Invalid file name: ' + fileName);
      }
      return decoded;
    })
    .join('/');
}

const matchSpecSegment = (
  spec: Exclude<PathSpecItem, { type: 'wildcard' }>,
  segment: string | undefined,
  mapping: Record<string, string | string[]>,
): boolean => {
  if (spec.type === 'literal') {
    return encodePath(spec.name) === segment;
  }
  if (segment === undefined) {
    return false;
  }
  const prefix = encodePath(spec.prefix ?? '');
  const suffix = encodePath(spec.suffix ?? '');
  if (!segment.startsWith(prefix) || !segment.endsWith(suffix)) {
    return false;
  }
  const value = decodeParam(
    segment.slice(prefix.length, suffix ? -suffix.length : undefined),
  );
  if (!value) {
    return false;
  }
  if (spec.name) {
    mapping[spec.name] = value;
  }
  return true;
};

export function getPathSegments(pathname: string): readonly string[] | null {
  if (!pathname.startsWith('/')) {
    return null;
  }
  const segments = pathname === '/' ? [] : pathname.slice(1).split('/');
  return segments.includes('') ? null : segments;
}

export function getPathMapping(
  pathSpec: PathSpec,
  pathname: string,
): Record<string, string | string[]> | null {
  const segments = getPathSegments(pathname);
  return segments && getPathMappingFromSegments(pathSpec, segments);
}

export function getPathMappingFromSegments(
  pathSpec: PathSpec,
  actual: readonly string[],
): Record<string, string | string[]> | null {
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
  const values: string[] = [];
  for (const segment of actual.slice(
    wildcardStartIndex,
    wildcardEndIndex + 1,
  )) {
    const value = decodeParam(segment);
    if (value === null) {
      return null;
    }
    values.push(value);
  }
  const wildcardName = pathSpec[wildcardStartIndex]!.name;
  if (wildcardName) {
    mapping[wildcardName] = values;
  }
  return mapping;
}

const escapeRegExp = (s: string) => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

export function pathSpecToRegExpSource(pathSpec: PathSpec) {
  const parts = pathSpec.map((item) => {
    if (item.type === 'literal') {
      return escapeRegExp(encodePath(item.name));
    } else if (item.type === 'group') {
      const prefix = escapeRegExp(encodePath(item.prefix ?? ''));
      const suffix = escapeRegExp(encodePath(item.suffix ?? ''));
      return `${prefix}([^/]+)${suffix}`;
    } else {
      return `(.*)`;
    }
  });
  return `^/${parts.join('/')}$`;
}
