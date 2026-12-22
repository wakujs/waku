export const ETAGS_ID = '_etags';
export const ETAGS_HEADER = 'X-Waku-Etags';

// Non-string sentinel, so it cannot collide with a (string) content validator.
export const IMMUTABLE_ETAG = 1;

export type Etag = string | typeof IMMUTABLE_ETAG;
export type Etags = Record<string, Etag>;

// '' clears a tag; only printable Latin-1 (no control chars) is header-safe
export function isValidEtag(value: unknown): value is Etag {
  return (
    value === IMMUTABLE_ETAG ||
    (typeof value === 'string' && value !== '' && /^[\x20-\x7e\xa0-\xff]+$/.test(value))
  );
}

export function parseClientEtags(serialized: string | null): Etags {
  if (!serialized) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    return {};
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {};
  }
  const etags: Etags = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (isValidEtag(value)) {
      etags[key] = value;
    }
  }
  return etags;
}

// Servers and proxies limit the size of request headers, commonly to 8 KB or 16 KB in total.
const MAX_CLIENT_ETAGS_LENGTH = 4096;

export function serializeClientEtags(etags: Etags): string {
  let entries = '';
  for (const [slotId, etag] of Object.entries(etags)) {
    const separator = entries && ',';
    const entry = `${separator}${JSON.stringify(slotId)}:${JSON.stringify(etag)}`.replace(
      /[\u007f-\uffff]/g,
      (char) => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'),
    );
    if (entries.length + entry.length <= MAX_CLIENT_ETAGS_LENGTH) {
      entries += entry;
    }
  }
  return `{${entries}}`;
}
