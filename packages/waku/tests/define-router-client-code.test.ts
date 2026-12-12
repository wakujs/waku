import { afterEach, describe, expect, it } from 'vitest';
import { getRouterPrefetchCode } from '../src/router/define-router-utils/client-code.js';

type Globals = {
  __WAKU_ROUTER_PREFETCH__?: (path: string, cb: (id: string) => void) => void;
};
const globals = globalThis as Globals;

// The generated prefetch code assigns globalThis.__WAKU_ROUTER_PREFETCH__.
const runPrefetch = (code: string) => {
  new Function(code)();
  const fn = globals.__WAKU_ROUTER_PREFETCH__!;
  return (path: string) => {
    const ids: string[] = [];
    fn(path, (id) => ids.push(id));
    return ids;
  };
};

afterEach(() => {
  delete globals.__WAKU_ROUTER_PREFETCH__;
});

describe('getRouterPrefetchCode', () => {
  it('deduplicates module ids while preserving per-route mappings', () => {
    const code = getRouterPrefetchCode({
      '/a': ['m1', 'm2'],
      '/b': ['m2', 'm3'],
    });
    // ids are deduped to a single shared list
    expect(code).toContain('["m1","m2","m3"]');
    const prefetch = runPrefetch(code);
    expect(prefetch('/a')).toEqual(['m1', 'm2']);
    expect(prefetch('/b')).toEqual(['m2', 'm3']);
  });

  it('preserves module ordering across many distinct and shared ids', () => {
    const entries = Array.from({ length: 64 }, (_, i) => ({
      path: `/page-${i}`,
      ids: ['shared', `module-${i}`, `module-${i + 1}`, 'shared'],
    }));
    const prefetch = runPrefetch(
      getRouterPrefetchCode(
        Object.fromEntries(entries.map(({ path, ids }) => [`^${path}$`, ids])),
      ),
    );
    for (const { path, ids } of entries) {
      expect(prefetch(path)).toEqual(ids);
    }
  });

  it('preserves matching priority and repeated references', () => {
    const prefetch = runPrefetch(
      getRouterPrefetchCode({
        '^/items': ['first', 'second', 'first'],
        '^/items/one$': ['second', 'unused'],
      }),
    );
    expect(prefetch('/items/one')).toEqual(['first', 'second', 'first']);
  });

  it('returns no modules for an empty matching pattern', () => {
    const prefetch = runPrefetch(
      getRouterPrefetchCode({ '^/empty$': [], '/': ['fallback'] }),
    );
    expect(prefetch('/empty')).toEqual([]);
  });

  it('emits no ids for a path with no matching pattern', () => {
    const prefetch = runPrefetch(getRouterPrefetchCode({ '/a': ['m1'] }));
    expect(prefetch('/no-match')).toEqual([]);
  });
});
