import { use } from 'react';
import { expect, test, vi } from 'vitest';
import { IMMUTABLE_ETAG } from '../src/lib/utils-isomorphic/etags.js';
import { bytesToStream } from '../src/lib/utils-isomorphic/stream.js';
import { renderHtmlStream } from '../src/lib/vite-rsc/ssr.js';
import { isImmutableElement, useElementsPromise } from '../src/minimal/client-runtime.js';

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

const renderHtml = async (rscStream = closed()) => {
  const { stream } = await renderHtmlStream(rscStream, closed(), {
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
        then: (_: unknown, reject: (e: unknown) => void) => reject(new Error('elements failed')),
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
    .mockReturnValueOnce(Promise.resolve({ App: null, _etags: { App: IMMUTABLE_ETAG } }))
    .mockReturnValueOnce(Promise.resolve(<AppImmutable />));
  expect(await renderHtml()).toContain('<p>true</p>');
});

const renderPayload = async (payload: Uint8Array) => {
  mocks.createFromReadableStream
    .mockReturnValueOnce(Promise.resolve({}))
    .mockReturnValueOnce(Promise.resolve(<p>html</p>));
  const html = await renderHtml(bytesToStream(payload));
  const chunks: BlobPart[] = [];
  for (const [, script] of html.matchAll(/<script>(.*?)<\/script>/gs)) {
    new Function('self', script!)({ __FLIGHT_DATA: chunks });
  }
  return new Blob(chunks).bytes();
};

test('delivers a large binary payload', async () => {
  const payload = new Uint8Array(200_000).fill(0x80);
  expect(await renderPayload(payload)).toEqual(payload);
});

test('delivers binary data after large multibyte text', async () => {
  // rsc-html-stream drops the start of a character that is split before a binary chunk.
  // The leading "a" puts every offset that is a multiple of 4 inside a character.
  const text = new TextEncoder().encode('a' + '\u{1f600}'.repeat(50_000));
  const payload = new Uint8Array([...text, 0xff]);
  expect(await renderPayload(payload)).toEqual(payload);
});
