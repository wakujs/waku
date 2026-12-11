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
      const renderRsc = vi.fn(async (_elements: Record<string, unknown>) =>
        makeStream(),
      );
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

describe('fsRouter param names', () => {
  const utils = {
    renderRsc: vi.fn(async () => makeStream()),
    renderHtml: vi.fn(),
    renderHtmlFallback: vi.fn(),
    loadBuildMetadata: vi.fn(),
  };

  it('rejects a page param named path', async () => {
    const router = fsRouter({
      './pages/[path].tsx': async () => ({
        default: About,
        getConfig: async () => ({ render: 'dynamic' as const }),
      }),
    });
    await expect(
      router.handleRequest(
        {
          type: 'http',
          pathname: '/x',
          req: new Request('http://localhost/x'),
        },
        utils,
      ),
    ).rejects.toThrowError('Param name "path" in /[path]');
  });

  it('serves an API route with a param named path', async () => {
    const router = fsRouter({
      './pages/_api/files/[path].ts': async () => ({
        GET: async () => new Response('file'),
      }),
    });
    const response = await router.handleRequest(
      {
        type: 'http',
        pathname: '/files/x',
        req: new Request('http://localhost/files/x'),
      },
      utils,
    );
    expect(await (response as Response).text()).toBe('file');
  });
});
