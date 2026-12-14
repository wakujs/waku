import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertNonReservedSlotId,
  getPathSpecCacheId,
} from '../src/router/create-pages-utils/element-ids.js';
import {
  cacheElementSource,
  createElementCache,
  getSlotCacheIdForTest,
} from '../src/router/define-router-utils/element-cache.js';
import type { PathSpec } from '../src/router/isomorphic-utils/path-spec.js';
import { serializeRsc } from '../src/server.js';

// Reversible stand-ins so a round-trip through the cache is observable.
vi.mock('../src/server.js', () => ({
  deserializeRsc: vi.fn(async (bytes: Uint8Array) =>
    JSON.parse(new TextDecoder().decode(bytes)),
  ),
  serializeRsc: vi.fn(async (el: unknown) =>
    new TextEncoder().encode(JSON.stringify(el)),
  ),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('element cache', () => {
  it('preload then get returns the deserialized value', async () => {
    const cache = createElementCache();
    cache.preload('slot/x', btoa(JSON.stringify('hello')));
    expect(await cache.get('slot/x')).toBe('hello');
  });

  it('restores UTF-8 bytes from a preloaded element', async () => {
    const cache = createElementCache();
    const value = '日本語🌏';
    cache.preload(
      'slot/x',
      Buffer.from(JSON.stringify(value)).toString('base64'),
    );
    expect(await cache.get('slot/x')).toBe(value);
  });

  it('set serializes and get returns the same value', async () => {
    const cache = createElementCache();
    await cache.set('slot/x', () => 'world');
    expect(await cache.get('slot/x')).toBe('world');
    expect(serializeRsc).toHaveBeenCalledTimes(1);
  });

  it('repeated set for one cache id does not replace or reserialize', async () => {
    const cache = createElementCache();
    await cache.set('slot/x', () => 'first');
    await cache.set('slot/x', () => 'second');
    expect(await cache.get('slot/x')).toBe('first');
    expect(serializeRsc).toHaveBeenCalledTimes(1);
  });

  it('shares a pending render and retries after it fails', async () => {
    const pending = Promise.withResolvers<string>();
    const render = vi
      .fn()
      .mockImplementationOnce(() => pending.promise)
      .mockResolvedValue('recovered');
    const source = cacheElementSource(
      { immutable: true, render },
      'slot/retry',
      createElementCache(),
    );
    const failure = new Error('temporary failure');
    const first = expect(source.render()).rejects.toBe(failure);
    const second = expect(source.render()).rejects.toBe(failure);
    expect(render).toHaveBeenCalledOnce();
    pending.reject(failure);
    await Promise.all([first, second]);
    await expect(source.render()).resolves.toBe('recovered');
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('retries serialization after it fails without retaining partial output', async () => {
    const failure = new Error('serialization failed');
    vi.mocked(serializeRsc).mockRejectedValueOnce(failure);
    const cache = createElementCache();
    await expect(cache.set('slot/retry', () => 'value')).rejects.toBe(failure);
    expect(cache.has('slot/retry')).toBe(false);
    await cache.set('slot/retry', () => 'value');
    expect(await cache.get('slot/retry')).toBe('value');
  });

  it('get returns undefined for an unknown cache id', () => {
    const cache = createElementCache();
    expect(cache.get('slot/missing')).toBeUndefined();
  });

  it('onSerialize persists bytes that another cache can restore', async () => {
    const onSerialize = vi.fn();
    const cache = createElementCache(onSerialize);
    await cache.set('slot/x', () => 'a');
    await cache.set('slot/x', () => 'b');
    expect(onSerialize).toHaveBeenCalledTimes(1);
    expect(onSerialize.mock.calls[0]![0]).toBe('slot/x');
    const restored = createElementCache();
    restored.preload('slot/x', onSerialize.mock.calls[0]![1]);
    expect(await restored.get('slot/x')).toBe('a');
  });

  it('slot and path-spec cache ids are stable', () => {
    expect(getSlotCacheIdForTest('main')).toBe('slot/main');
    expect(getSlotCacheIdForTest('main')).toBe(getSlotCacheIdForTest('main'));
    const pathSpec: PathSpec = [{ type: 'literal', name: 'foo' }];
    expect(getPathSpecCacheId(pathSpec)).toBe(
      `pathSpec/${JSON.stringify(pathSpec)}`,
    );
  });

  it('rejects reserved slot ids', () => {
    for (const id of ['root', 'route:home', 'slice:sidebar', 'Main']) {
      expect(() => assertNonReservedSlotId(id)).toThrow('Element ID cannot be');
    }
  });

  it('accepts ordinary lowercase custom element ids', () => {
    for (const id of ['main', 'my-element', 'foo123']) {
      expect(() => assertNonReservedSlotId(id)).not.toThrow();
    }
  });
});
