import { addBase } from './path.js';

const hasDotSegment = (path: string) =>
  /(?:^|[/\\]|%2f|%5c)(?:\.|%2e){1,2}(?=$|[/\\]|%2f|%5c)/i.test(path);

export function encodeRscPath(rscPath: string) {
  if (/[?#\\]|\p{Cc}/u.test(rscPath) || hasDotSegment(rscPath)) {
    throw new Error('Invalid rscPath: ' + rscPath);
  }
  if (rscPath === '') {
    rscPath = '_';
  } else {
    if (rscPath.startsWith('_') || rscPath.startsWith('/')) {
      rscPath = '_' + rscPath;
    }
    if (rscPath.endsWith('_') || rscPath.endsWith('/')) {
      rscPath += '_';
    }
  }
  return rscPath + '.txt';
}

export function decodeRscPath(encoded: string) {
  let rscPath = encoded.slice(0, -'.txt'.length);
  if (rscPath.startsWith('_')) {
    rscPath = rscPath.slice(1);
  }
  if (rscPath.endsWith('_')) {
    rscPath = rscPath.slice(0, -1);
  }
  if (encodeRscPath(rscPath) !== encoded) {
    throw new Error('Invalid encoded rscPath');
  }
  return rscPath;
}

/**
 * Encodes `rscPath` under Waku's configured base path and RSC endpoint.
 * Returns a new URL preserving `baseUrl`'s origin, query, and fragment.
 * `baseUrl` must be absolute. Throws for an `rscPath` that a URL path does not
 * keep as written: one that has a `.` or `..` segment, also when
 * percent-encoded, or contains `?`, `#`, `\` or a control character.
 */
export function formatRscUrl(rscPath: string, baseUrl: string | URL): URL {
  const url = new URL(baseUrl);
  url.pathname = addBase(
    '/' +
      (import.meta.env?.WAKU_CONFIG_RSC_BASE ?? 'RSC') +
      '/' +
      encodeRscPath(rscPath),
    import.meta.env?.WAKU_CONFIG_BASE_PATH ?? '/',
  );
  return url;
}

const SERVER_FUNCTION_PREFIX = 'F/';

export function encodeServerFunctionId(serverFunctionId: string) {
  const [file, name] = serverFunctionId.split('#') as [string, string];
  if (name.includes('/')) {
    throw new Error('Function name must not include `/`: ' + name);
  }
  if (file.startsWith('_') || file.startsWith('/')) {
    return SERVER_FUNCTION_PREFIX + '_' + file + '/' + name;
  }
  return SERVER_FUNCTION_PREFIX + file + '/' + name;
}

export function decodeServerFunctionId(encoded: string) {
  if (!encoded.startsWith(SERVER_FUNCTION_PREFIX)) {
    return null;
  }
  const index = encoded.lastIndexOf('/');
  let file = encoded.slice(SERVER_FUNCTION_PREFIX.length, index);
  const name = encoded.slice(index + 1);
  if (file.startsWith('_')) {
    file = file.slice(1);
  }
  const serverFunctionId = file + '#' + name;
  if (encodeServerFunctionId(serverFunctionId) !== encoded) {
    throw new Error('Invalid encoded serverFunctionId');
  }
  return serverFunctionId;
}
