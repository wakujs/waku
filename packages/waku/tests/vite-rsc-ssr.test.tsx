import { use } from 'react';
import { expect, test, vi } from 'vitest';
import { IMMUTABLE_ETAG } from '../src/lib/utils-isomorphic/etags.js';
import { renderHtmlStream } from '../src/lib/vite-rsc/ssr.js';
import {
  isImmutableElement,
  useElementsPromise,
} from '../src/minimal/client-runtime.js';

const mocks = vi.hoisted(() => ({
  createFromReadableStream: vi.fn(),
}));
vi.mock('@vitejs/plugin-rsc/ssr', () => ({
  createFromReadableStream: mocks.createFromReadableStream,
  getClientEntryUrl: () => '/entry.js',
}));
vi.mock('virtual:vite-rsc-waku/html-shell', () => ({ default: '' }));
vi.mock('virtual:vite-rsc-waku/html-transform', () => ({
  default: undefined,
}));

const closed = () => new ReadableStream({ start: (c) => c.close() });

const renderHtml = async () => {
  const { stream } = await renderHtmlStream(closed(), closed(), {
    rscPath: undefined,
    formState: undefined,
    nonce: undefined,
    extraScriptContent: undefined,
    debugId: undefined,
    onError: () => undefined,
  });
  return new Response(stream).text();
};

test('does not leave a failed elements payload unhandled', async () => {
  const unhandled = vi.fn();
  process.on('unhandledRejection', unhandled);
  try {
    mocks.createFromReadableStream
      .mockReturnValueOnce({
        then: (_: unknown, reject: (e: unknown) => void) =>
          reject(new Error('elements failed')),
      })
      .mockReturnValueOnce(Promise.resolve(<p>html</p>));
    expect(await renderHtml()).toContain('<p>html</p>');
    await new Promise((resolve) => setTimeout(resolve));
  } finally {
    process.off('unhandledRejection', unhandled);
  }
  expect(unhandled).not.toHaveBeenCalled();
});

const AppImmutable = () => {
  const elements = use(useElementsPromise());
  return <p>{String(isImmutableElement(elements, 'App'))}</p>;
};

test('reads immutable etags from the elements payload', async () => {
  mocks.createFromReadableStream
    .mockReturnValueOnce(
      Promise.resolve({ App: null, _etags: { App: IMMUTABLE_ETAG } }),
    )
    .mockReturnValueOnce(Promise.resolve(<AppImmutable />));
  expect(await renderHtml()).toContain('<p>true</p>');
});
