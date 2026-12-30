import { createElement } from 'react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fsRouter } from '../src/router/fs-router.js';

vi.mock('../src/server.js', () => ({
  deserializeRsc: vi.fn().mockResolvedValue(null),
  serializeRsc: vi.fn().mockResolvedValue(new Uint8Array([1])),
}));

const makeStream = () =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([1]));
      controller.close();
    },
  });

const About = () => createElement('p', null, 'about');

describe('fsRouter', () => {
  it.each(['./pages/about.tsx', '../pages/about.tsx', '/pages/about.tsx'])(
    'serves a page from the glob key %s',
    async (key) => {
      const renderRsc = vi.fn(async (_elements: Record<string, unknown>) => makeStream());
      const router = fsRouter({
        [key]: async () => ({
          default: About,
          getConfig: async () => ({ render: 'dynamic' as const }),
        }),
      });
      await router.handleRequest(
        {
          type: 'rsc',
          rscPath: 'R/about',
          rscParams: undefined,
          pathname: '/RSC/R/about.txt',
          req: new Request('http://localhost/RSC/R/about.txt'),
        },
        {
          renderRsc,
          renderHtml: vi.fn(),
          renderHtmlFallback: vi.fn(),
          loadBuildMetadata: vi.fn(),
        },
      );
      const page = renderRsc.mock.calls[0]![0]['page:/about'] as ReactElement;
      expect(page.type).toBe(About);
    },
  );
});

describe('fsRouter params', () => {
  it('passes a [path] param in params, next to the path prop', async () => {
    const renderRsc = vi.fn(async (_elements: Record<string, unknown>) => makeStream());
    const router = fsRouter({
      './pages/[path].tsx': async () => ({
        default: About,
        getConfig: async () => ({ render: 'dynamic' as const }),
      }),
    });
    await router.handleRequest(
      {
        type: 'rsc',
        rscPath: 'R/x',
        rscParams: undefined,
        pathname: '/RSC/R/x.txt',
        req: new Request('http://localhost/RSC/R/x.txt'),
      },
      {
        renderRsc,
        renderHtml: vi.fn(),
        renderHtmlFallback: vi.fn(),
        loadBuildMetadata: vi.fn(),
      },
    );
    const page = renderRsc.mock.calls[0]![0]['page:/[path]'] as ReactElement<{
      params: unknown;
      path: string;
    }>;
    expect(page.props.params).toEqual({ path: 'x' });
    expect(page.props.path).toBe('/x');
  });
});

describe('fsRouter underscore names', () => {
  const requestRsc = async (
    file: string,
    rscPath: string,
    getConfig: () => unknown = async () => ({ render: 'dynamic' }),
  ) => {
    const renderRsc = vi.fn(async (_elements: Record<string, unknown>) => makeStream());
    const router = fsRouter({ [file]: async () => ({ default: About, getConfig }) });
    await router.handleRequest(
      {
        type: 'rsc',
        rscPath,
        rscParams: undefined,
        pathname: `/RSC/${rscPath}.txt`,
        req: new Request(`http://localhost/RSC/${rscPath}.txt`),
      },
      {
        renderRsc,
        renderHtml: vi.fn(),
        renderHtmlFallback: vi.fn(),
        loadBuildMetadata: vi.fn(),
      },
    );
    return renderRsc.mock.calls[0]![0];
  };

  it.each([
    ['./pages/_foo/index.tsx', '_foo'],
    ['./pages/bar/_foo.tsx', '_foo'],
    ['./pages/bar/_api/foo.ts', '_api'],
    ['./pages/_layout/index.tsx', '_layout'],
    ['./pages/_api/_foo.ts', '_foo'],
    ['./pages/_slices/_layout.tsx', '_layout'],
  ])('rejects %s', async (file, name) => {
    // The file can be a helper, whose exports are not route exports.
    const getConfig = () => {
      throw new Error('getConfig was called');
    };
    await expect(requestRsc(file, 'R/', getConfig)).rejects.toThrow(
      `Invalid name "${name}" in ${file.slice(2)}. `,
    );
  });

  it.each([
    ['./pages/__foo.tsx', 'R/__foo', 'page:/_foo'],
    ['./pages/bar/__foo/index.tsx', 'R/bar/_foo', 'page:/bar/_foo'],
    ['./pages/__layout.tsx', 'R/__layout', 'page:/_layout'],
    ['./pages/___foo.tsx', 'R/___foo', 'page:/__foo'],
    ['./pages/_slices/__foo.tsx', 'S/_foo', 'slice:_foo'],
  ])('serves %s with one underscore less', async (file, rscPath, elementId) => {
    expect(await requestRsc(file, rscPath)).toHaveProperty([elementId]);
  });

  it('serves an API route with one underscore less', async () => {
    const router = fsRouter({
      './pages/_api/__health.ts': async () => ({ GET: async () => new Response('ok') }),
    });
    const response = await router.handleRequest(
      { type: 'http', pathname: '/_health', req: new Request('http://localhost/_health') },
      {
        renderRsc: vi.fn(),
        renderHtml: vi.fn(),
        renderHtmlFallback: vi.fn(),
        loadBuildMetadata: vi.fn(),
      },
    );
    expect(await (response as Response).text()).toBe('ok');
  });
});
