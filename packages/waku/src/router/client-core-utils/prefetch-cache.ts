import { unstable_combineElements as combineElements } from 'waku/minimal/client';

type Elements = Readonly<Record<string | symbol, unknown>>;

type PrefetchMode = 'always' | 'once';

export type PrefetchOptions = {
  /** Default: dedupe by TTL only. `'once'` also skips if this path was already stored. */
  mode?: PrefetchMode;
  /** Milliseconds; defaults to `PREFETCH_TTL`. */
  ttl?: number;
};

export type PrefetchEntry = {
  promise: Promise<Elements>;
  expiresAt: number;
  rscPath: string;
  resolved?: Elements;
};

type PrefetchCache = Map<string, PrefetchEntry>;

type PrefetchedElementsEntry =
  | { pending: number; elements: null }
  | { elements: Elements };

type PrefetchedElementsCache = Map<string, PrefetchedElementsEntry>;

const PREFETCH_TTL = 1000 * 60;
export const PREFETCH_TTL_FOR_TEST = PREFETCH_TTL;
const PREFETCH_LIMIT = 100;
export const PREFETCH_LIMIT_FOR_TEST = PREFETCH_LIMIT;

const getPrefetchCacheKey = (rscPath: string, query: string): string =>
  rscPath + '\0' + query;

const getPrefetch = (
  prefetchCache: PrefetchCache,
  key: string,
  now: number,
): PrefetchEntry | undefined => {
  const entry = prefetchCache.get(key);
  if (entry && entry.expiresAt <= now) {
    prefetchCache.delete(key);
    return undefined;
  }
  return entry;
};

const setPrefetch = (
  prefetchCache: PrefetchCache,
  key: string,
  entry: PrefetchEntry,
): void => {
  while (prefetchCache.size >= PREFETCH_LIMIT) {
    const oldest = prefetchCache.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    prefetchCache.delete(oldest);
  }
  prefetchCache.set(key, entry);
};

const getPrefetchedElements = (
  prefetchedElementsCache: PrefetchedElementsCache,
  rscPath: string,
): Elements | undefined => {
  const entry = prefetchedElementsCache.get(rscPath);
  if (!entry || 'pending' in entry) {
    return undefined;
  }
  return entry.elements;
};

const reservePrefetchedElements = (
  prefetchedElementsCache: PrefetchedElementsCache,
  rscPath: string,
): PrefetchedElementsEntry | undefined => {
  const entry = prefetchedElementsCache.get(rscPath);
  if (entry) {
    if ('pending' in entry) {
      entry.pending++;
      return entry;
    }
    return undefined;
  }
  if (prefetchedElementsCache.size >= PREFETCH_LIMIT) {
    const oldestKey = prefetchedElementsCache.keys().next().value;
    if (oldestKey !== undefined) {
      prefetchedElementsCache.delete(oldestKey);
    }
  }
  const reservation = { pending: 1, elements: null };
  prefetchedElementsCache.set(rscPath, reservation);
  return reservation;
};

const releasePrefetchedElements = (
  prefetchedElementsCache: PrefetchedElementsCache,
  rscPath: string,
  reservation: PrefetchedElementsEntry | undefined,
): void => {
  const current = prefetchedElementsCache.get(rscPath);
  if (current && current === reservation && 'pending' in current) {
    current.pending--;
    if (current.pending === 0) {
      prefetchedElementsCache.delete(rscPath);
    }
  }
};

const mergePrefetchedElements = (
  prefetchedElementsCache: PrefetchedElementsCache,
  rscPath: string,
  elements: Elements,
): void => {
  const entry = prefetchedElementsCache.get(rscPath);
  const existing = entry?.elements;
  if (!entry) {
    reservePrefetchedElements(prefetchedElementsCache, rscPath);
  }
  prefetchedElementsCache.set(rscPath, {
    elements: existing ? combineElements(existing, elements) : elements,
  });
};

type PrefetchManager = {
  prefetch: (
    rscPath: string,
    query: string,
    fetchElements: (base: Elements | undefined) => Promise<Elements>,
    options: PrefetchOptions | undefined,
  ) => void;
  get: (rscPath: string, query: string) => PrefetchEntry | undefined;
  getElements: (rscPath: string) => Elements | undefined;
  expire: (keep: (rscPath: string, resolved: Elements) => boolean) => void;
  clear: () => void;
};

export function createPrefetchManager(): PrefetchManager {
  let prefetchCache: PrefetchCache = new Map();
  let prefetchedElementsCache: PrefetchedElementsCache = new Map();
  return {
    prefetch: (rscPath, query, fetchElements, options) =>
      startPrefetch(
        prefetchCache,
        prefetchedElementsCache,
        rscPath,
        query,
        fetchElements,
        options,
      ),
    get: (rscPath, query) =>
      getPrefetch(
        prefetchCache,
        getPrefetchCacheKey(rscPath, query),
        Date.now(),
      ),
    getElements: (rscPath) =>
      getPrefetchedElements(prefetchedElementsCache, rscPath),
    expire: (keep) => {
      for (const [key, entry] of prefetchCache) {
        if (!(entry.resolved && keep(entry.rscPath, entry.resolved))) {
          prefetchCache.delete(key);
        }
      }
    },
    clear: () => {
      // replace the maps so an in-flight prefetch completes into detached ones
      prefetchCache = new Map();
      prefetchedElementsCache = new Map();
    },
  };
}

const startPrefetch = (
  prefetchCache: PrefetchCache,
  prefetchedElementsCache: PrefetchedElementsCache,
  rscPath: string,
  query: string,
  fetchElements: (base: Elements | undefined) => Promise<Elements>,
  options: PrefetchOptions | undefined,
): void => {
  if (options?.mode === 'once' && prefetchedElementsCache.has(rscPath)) {
    return;
  }
  // Keep an already-resolved response within the ttl instead of replacing it
  // with an in-flight one.
  const key = getPrefetchCacheKey(rscPath, query);
  const now = Date.now();
  if (getPrefetch(prefetchCache, key, now)) {
    return;
  }
  const base = getPrefetchedElements(prefetchedElementsCache, rscPath);
  const response = fetchElements(base);
  const promise = base
    ? response.then((elements) => combineElements(base, elements))
    : response;
  const entry: PrefetchEntry = {
    promise,
    expiresAt: now + (options?.ttl ?? PREFETCH_TTL),
    rscPath,
  };
  setPrefetch(prefetchCache, key, entry);
  const reservation = reservePrefetchedElements(
    prefetchedElementsCache,
    rscPath,
  );
  promise.then(
    (resolved) => {
      entry.resolved = resolved;
      mergePrefetchedElements(prefetchedElementsCache, rscPath, resolved);
    },
    () => {
      // TODO a negative ttl, so a route that answers with a document location
      // is not fetched again on every hover
      if (prefetchCache.get(key) === entry) {
        prefetchCache.delete(key);
      }
      releasePrefetchedElements(prefetchedElementsCache, rscPath, reservation);
    },
  );
};
