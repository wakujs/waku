import { describe, expect, it, vi } from 'vitest';
import { createConfigRegistry } from '../src/router/create-pages-utils/config-registry.js';
import type { RuntimeConfig } from '../src/router/create-pages-utils/config.js';
import { parsePathWithSlug } from '../src/router/isomorphic-utils/path-spec.js';
import type { PathSpec } from '../src/router/isomorphic-utils/path-spec.js';

// element-cache (pulled in transitively) imports these; the registry never uses them.
vi.mock('../src/server.js', () => ({
  deserializeRsc: vi.fn(),
  serializeRsc: vi.fn(),
}));

const literal = (name: string): PathSpec => [{ type: 'literal', name }];

const route = (
  name: string,
  opts: {
    isStatic?: boolean;
    elements?: Record<string, unknown>;
    pathPatternSpec?: PathSpec;
  } = {},
): RuntimeConfig =>
  ({
    type: 'route',
    pathSpec: literal(name),
    isStatic: opts.isStatic ?? false,
    rootElement: { isStatic: false, renderer: () => `root:${name}` },
    routeElement: { isStatic: false, renderer: () => `route:${name}` },
    elements: opts.elements ?? {},
    ...(opts.pathPatternSpec ? { pathPatternSpec: opts.pathPatternSpec } : {}),
  }) as unknown as RuntimeConfig;

const api = (name: string): RuntimeConfig =>
  ({
    type: 'api',
    pathSpec: literal(name),
    isStatic: false,
    handler: async () => new Response('ok'),
  }) as unknown as RuntimeConfig;

const slice = (
  id: string,
  opts: { pathSpec?: PathSpec; isStatic?: boolean } = {},
): RuntimeConfig =>
  ({
    type: 'slice',
    id,
    isStatic: opts.isStatic ?? false,
    renderer: async () => `slice:${id}`,
    ...(opts.pathSpec ? { pathSpec: opts.pathSpec } : {}),
  }) as unknown as RuntimeConfig;

describe('config registry initialization', () => {
  it('throws "configs not initialized" from accessors before initialize', () => {
    const registry = createConfigRegistry(async () => [route('a')]);
    expect(() => registry.getAll()).toThrow('configs not initialized');
    expect(() => registry.has404()).toThrow('configs not initialized');
    expect(() => registry.findPathConfig('/a')).toThrow(
      'configs not initialized',
    );
  });

  it('rejects reserved element ids during initialize', async () => {
    const registry = createConfigRegistry(async () => [
      route('a', {
        elements: { root: { isStatic: false, renderer: () => 'x' } },
      }),
    ]);
    await expect(registry.initialize()).rejects.toThrow('Element ID cannot be');
  });

  it('rejects a static slice that declares a pathSpec', async () => {
    const registry = createConfigRegistry(async () => [
      slice('s', { isStatic: true, pathSpec: literal('s') }),
    ]);
    await expect(registry.initialize()).rejects.toThrow(
      'static slice "s" cannot have a pathSpec',
    );
  });
});

describe('config registry queries', () => {
  it('detects whether a 404 route exists', async () => {
    const with404 = createConfigRegistry(async () => [route('404')]);
    await with404.initialize();
    expect(with404.has404()).toBe(true);

    const without = createConfigRegistry(async () => [route('home')]);
    await without.initialize();
    expect(without.has404()).toBe(false);
  });

  it('matches route/api by path and slice by id', async () => {
    const registry = createConfigRegistry(async () => [
      route('page'),
      api('data'),
      slice('sb'),
    ]);
    await registry.initialize();
    expect(registry.findPathConfig('/page')?.config.type).toBe('route');
    expect(registry.findPathConfig('/data')?.config.type).toBe('api');
    expect(registry.findPathConfig('/nope')).toBeUndefined();
    expect(registry.findSliceConfig('sb')?.sliceConfig.id).toBe('sb');
    expect(registry.findSliceConfig('missing')).toBeUndefined();
  });

  it('returns the matching configuration and its parameters in registration order', async () => {
    const dynamicApi = {
      ...api('unused'),
      pathSpec: parsePathWithSlug('/api/pre-[id]'),
    };
    const fallbackRoute = {
      ...route('unused'),
      pathSpec: parsePathWithSlug('/[...rest]'),
    };
    const registry = createConfigRegistry(async () => [
      dynamicApi,
      fallbackRoute,
    ]);
    await registry.initialize();
    expect(registry.findPathConfig('/api/pre-123')).toEqual({
      config: dynamicApi,
      params: { id: '123' },
    });
    expect(registry.findPathConfig('/api/pre-')).toEqual({
      config: fallbackRoute,
      params: { rest: ['api', 'pre-'] },
    });
    expect(registry.findPathConfig('/api//pre-123')).toBeUndefined();
    expect(registry.findPathConfig('/')).toEqual({
      config: fallbackRoute,
      params: { rest: [] },
    });
    expect(registry.findPathConfig('/api/pre-a%2Fb')).toEqual({
      config: dynamicApi,
      params: { id: 'a/b' },
    });
  });

  it.each([true, false])(
    'preserves exact and dynamic-first precedence (exact first: %s)',
    async (exactFirst) => {
      const dynamic = Array.from({ length: 64 }, (_, i) => ({
        ...api('unused'),
        pathSpec: parsePathWithSlug(`/[prefix]/r${i}/[id]`),
      }));
      const exact = {
        ...route('unused'),
        pathSpec: parsePathWithSlug('/common/r32/123'),
      };
      const registry = createConfigRegistry(async () =>
        exactFirst ? [exact, ...dynamic] : [...dynamic, exact],
      );
      await registry.initialize();
      expect(registry.findPathConfig('/common/r32/123')).toEqual(
        exactFirst
          ? { config: exact, params: {} }
          : { config: dynamic[32], params: { prefix: 'common', id: '123' } },
      );
      expect(registry.findPathConfig('/other/r63/456')).toEqual({
        config: dynamic[63],
        params: { prefix: 'other', id: '456' },
      });
      expect(registry.findPathConfig('/common/r64/123')).toBeUndefined();
      expect(registry.findPathConfig('/common/r32/123/')).toBeUndefined();
    },
  );

  it('retains slice matching order and direct IDs even when parsing fails', async () => {
    const pattern = slice('pattern', {
      pathSpec: parsePathWithSlug('/docs/[...parts]'),
    });
    const exact = slice('docs/a/b');
    const odd = slice('odd//id');
    const registry = createConfigRegistry(async () => [pattern, exact, odd]);
    await registry.initialize();
    expect(registry.findSliceConfig('docs/a/b')).toEqual({
      sliceConfig: pattern,
      params: { parts: ['a', 'b'] },
    });
    expect(registry.findSliceConfig('odd//id')).toEqual({ sliceConfig: odd });
    expect(registry.findSliceConfig('docs//a')).toBeUndefined();
    expect(registry.findSliceConfig('docs/日本語/100%')).toEqual({
      sliceConfig: pattern,
      params: { parts: ['日本語', '100%'] },
    });
    const exactFirst = createConfigRegistry(async () => [exact, pattern]);
    await exactFirst.initialize();
    expect(exactFirst.findSliceConfig('docs/a/b')).toEqual({
      sliceConfig: exact,
    });
  });
});
