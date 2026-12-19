import { afterEach, describe, expect, it, vi } from 'vitest';
import { ETAGS_ID } from '../src/lib/utils-isomorphic/etags.js';
import {
  adoptElements,
  collectEtags,
} from '../src/minimal/client-utils/element-etags.js';
import {
  PREFETCH_LIMIT_FOR_TEST,
  PREFETCH_TTL_FOR_TEST,
  createPrefetchManager,
} from '../src/router/client-core-utils/prefetch-cache.js';

type PrefetchManager = ReturnType<typeof createPrefetchManager>;

type Elements = Record<string, unknown>;

const pending = () => new Promise<Elements>(() => {});

const settle = async (
  manager: PrefetchManager,
  rscPath: string,
  query: string,
  elements: Elements,
) => {
  let resolveFetch: (value: Elements) => void = () => {};
  manager.prefetch(
    rscPath,
    query,
    () =>
      new Promise<Elements>((resolve) => {
        resolveFetch = resolve;
      }),
    undefined,
  );
  resolveFetch(elements);
  await Promise.resolve();
  await Promise.resolve();
};

const reject = async (
  manager: PrefetchManager,
  rscPath: string,
  query: string,
) => {
  let rejectFetch: (reason: unknown) => void = () => {};
  manager.prefetch(
    rscPath,
    query,
    () =>
      new Promise<Elements>((_resolve, rejectPromise) => {
        rejectFetch = rejectPromise;
      }),
    undefined,
  );
  rejectFetch(new Error('network'));
  await Promise.resolve();
  await Promise.resolve();
};

describe('router prefetch manager', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('has a positive default ttl', () => {
    expect(PREFETCH_TTL_FOR_TEST).toBeGreaterThan(0);
  });

  it('dedupes by path and query within the ttl', () => {
    const manager = createPrefetchManager();
    let calls = 0;
    const fetcher = () => {
      calls += 1;
      return pending();
    };
    manager.prefetch('/x', 'a=1', fetcher, undefined);
    manager.prefetch('/x', 'a=1', fetcher, undefined);
    manager.prefetch('/x', 'a=2', fetcher, undefined);
    manager.prefetch('/y', 'a=1', fetcher, undefined);
    expect(calls).toBe(3);
  });

  it('expires an entry after its ttl', () => {
    vi.useFakeTimers();
    const manager = createPrefetchManager();
    let calls = 0;
    const fetcher = () => {
      calls += 1;
      return pending();
    };
    manager.prefetch('/x', '', fetcher, { ttl: 1000 });
    expect(manager.get('/x', '')).toBeDefined();
    vi.advanceTimersByTime(1001);
    expect(manager.get('/x', '')).toBeUndefined();
    manager.prefetch('/x', '', fetcher, { ttl: 1000 });
    expect(calls).toBe(2);
  });

  it('bounds the cache at PREFETCH_LIMIT, evicting the oldest first', () => {
    const manager = createPrefetchManager();
    for (let i = 0; i < PREFETCH_LIMIT_FOR_TEST + 5; i += 1) {
      manager.prefetch('/p', String(i), pending, undefined);
    }
    expect(manager.get('/p', '0')).toBeUndefined();
    expect(manager.get('/p', '4')).toBeUndefined();
    expect(manager.get('/p', '5')).toBeDefined();
    expect(
      manager.get('/p', String(PREFETCH_LIMIT_FOR_TEST + 4)),
    ).toBeDefined();
  });

  it('merges responses for the same rscPath in the store', async () => {
    const manager = createPrefetchManager();
    await settle(manager, '/p', 'q=a', { a: 1 });
    await settle(manager, '/p', 'q=b', { b: 2 });
    expect(manager.getElements('/p')).toEqual({ a: 1, b: 2 });
  });

  it('bounds the store at PREFETCH_LIMIT, evicting the oldest first', async () => {
    const manager = createPrefetchManager();
    for (let i = 0; i < PREFETCH_LIMIT_FOR_TEST + 5; i += 1) {
      await settle(manager, `/p${i}`, '', { i });
    }
    expect(manager.getElements('/p0')).toBeUndefined();
    expect(manager.getElements('/p4')).toBeUndefined();
    expect(manager.getElements('/p5')).toBeDefined();
    expect(
      manager.getElements(`/p${PREFETCH_LIMIT_FOR_TEST + 4}`),
    ).toBeDefined();
    // merging into an existing entry does not evict another one
    await settle(manager, '/p5', 'q=b', { j: 1 });
    expect(manager.getElements('/p5')).toEqual({ i: 5, j: 1 });
    expect(manager.getElements('/p6')).toBeDefined();
  });

  it('mode once skips a route that is already stored or in flight', async () => {
    const manager = createPrefetchManager();
    let fetched = 0;
    let resolveFetch: (value: Elements) => void = () => {};
    const fetcher = () => {
      fetched += 1;
      return new Promise<Elements>((resolve) => {
        resolveFetch = resolve;
      });
    };
    manager.prefetch('/p', 'q=a', fetcher, { mode: 'once' });
    manager.prefetch('/p', 'q=b', fetcher, { mode: 'once' });
    expect(fetched).toBe(1);
    resolveFetch({ a: 1 });
    await Promise.resolve();
    expect(manager.getElements('/p')).toEqual({ a: 1 });
  });

  it('passes the stored entry to the fetcher as the base', async () => {
    const manager = createPrefetchManager();
    await settle(manager, '/p', 'q=a', { a: 1 });
    let received: unknown = 'unset';
    manager.prefetch(
      '/p',
      'q=b',
      (base) => {
        received = base;
        return pending();
      },
      undefined,
    );
    expect(received).toEqual({ a: 1 });
  });

  it('passes no base while the first prefetch is in flight', () => {
    const manager = createPrefetchManager();
    manager.prefetch('/p', 'q=a', pending, { mode: 'always' });
    let received: unknown = 'unset';
    manager.prefetch(
      '/p',
      'q=b',
      (base) => {
        received = base;
        return pending();
      },
      undefined,
    );
    expect(received).toBeUndefined();
  });

  it('materializes a prefetched response patch with its retained values and validators', async () => {
    const manager = createPrefetchManager();
    await settle(
      manager,
      '/p',
      'q=a',
      adoptElements({
        shared: 'cached',
        [ETAGS_ID]: { shared: 'shared-v1' },
      }),
    );
    manager.prefetch(
      '/p',
      'q=b',
      async () =>
        adoptElements({
          page: 'fresh',
          [ETAGS_ID]: { page: 'page-v2' },
        }),
      undefined,
    );
    const elements = await manager.get('/p', 'q=b')!.promise;
    expect(elements).toEqual({ shared: 'cached', page: 'fresh' });
    expect(collectEtags(elements)).toEqual({
      shared: 'shared-v1',
      page: 'page-v2',
    });
    expect(manager.getElements('/p')).toEqual(elements);
  });

  it('releases only an unfulfilled reservation', async () => {
    const manager = createPrefetchManager();
    await reject(manager, '/p', 'q=a');
    expect(manager.getElements('/p')).toBeUndefined();
    await settle(manager, '/p', 'q=b', { a: 1 });
    await reject(manager, '/p', 'q=c');
    expect(manager.getElements('/p')).toEqual({ a: 1 });
  });

  it('skips once until the last pending query fails', async () => {
    const manager = createPrefetchManager();
    const first = Promise.withResolvers<Elements>();
    const fetcher = vi.fn(pending);
    manager.prefetch('/p', 'a', () => first.promise, undefined);
    await reject(manager, '/p', 'b');
    manager.prefetch('/p', 'c', fetcher, { mode: 'once' });
    expect(fetcher).not.toHaveBeenCalled();

    first.reject(new Error('network'));
    await Promise.resolve();
    manager.prefetch('/p', 'c', fetcher, { mode: 'once' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('skips once when a pending query expires and another fails', async () => {
    const manager = createPrefetchManager();
    const fetcher = vi.fn(pending);
    manager.prefetch('/p', 'a', pending, undefined);
    manager.expire(() => false);
    await reject(manager, '/p', 'b');
    manager.prefetch('/p', 'c', fetcher, { mode: 'once' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps a new reservation when an evicted request fails', async () => {
    const manager = createPrefetchManager();
    const old = Promise.withResolvers<Elements>();
    manager.prefetch('/p', 'a', () => old.promise, undefined);
    for (let i = 0; i < PREFETCH_LIMIT_FOR_TEST; i++) {
      manager.prefetch('/other/' + i, '', pending, undefined);
    }
    const retry = vi.fn(pending);
    manager.prefetch('/p', 'a', retry, { mode: 'once' });
    expect(retry).toHaveBeenCalledOnce();

    old.reject(new Error('network'));
    await Promise.resolve();

    const fetcher = vi.fn(pending);
    manager.prefetch('/p', 'b', fetcher, { mode: 'once' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('a prefetch in flight at clear() completes into a detached store', async () => {
    const manager = createPrefetchManager();
    let resolveFetch!: (elements: Elements) => void;
    manager.prefetch(
      '/p',
      '',
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
      undefined,
    );
    manager.clear();
    resolveFetch({ a: 1 });
    await Promise.resolve();
    await Promise.resolve();
    expect(manager.getElements('/p')).toBeUndefined();
    expect(manager.get('/p', '')).toBeUndefined();
  });
});
