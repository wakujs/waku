import { use } from 'react';
import { expect, test, vi } from 'vitest';
import type { Unstable_ClientRenderer } from '../src/client.js';
import { IMMUTABLE_ETAG } from '../src/lib/utils-isomorphic/etags.js';
import { bytesToStream } from '../src/lib/utils-isomorphic/stream.js';
import { renderHtmlStream } from '../src/lib/vite-rsc/ssr.js';
import { isImmutableElement, useElementsPromise } from '../src/minimal/client-runtime.js';

const mocks = vi.hoisted(() => ({
  createFromReadableStream: vi.fn(),
  clientEnhancer: vi.fn((next: Unstable_ClientRenderer) => next),
}));
vi.mock('@vitejs/plugin-rsc/ssr', () => ({
  createFromReadableStream: mocks.createFromReadableStream,
  getClientEntryUrl: () => '/entry.js',
}));
vi.mock('virtual:vite-rsc-waku/client-enhancer', () => ({
  default: mocks.clientEnhancer,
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

const renderFlightData = async (rscStream: ReadableStream<Uint8Array>) => {
  mocks.createFromReadableStream
    .mockReturnValueOnce(Promise.resolve({}))
    .mockReturnValueOnce(Promise.resolve(<p>html</p>));
  const html = await renderHtml(rscStream);
  const flightData: BlobPart[] = [];
  for (const [, script] of html.matchAll(/<script>(.*?)<\/script>/gs)) {
    new Function('self', script!)({ __FLIGHT_DATA: flightData });
  }
  return flightData;
};

test('delivers a large payload that is not UTF-8', async () => {
  const payload = new Uint8Array(200_000).fill(0x61);
  // the first byte of a multibyte character, at the end of the first batch
  payload[0x7fff] = 0xc2;
  const flightData = await renderFlightData(bytesToStream(payload));
  expect(await new Blob(flightData).bytes()).toEqual(payload);
});

test('delivers a byte order mark at the start of a batch', async () => {
  const payload = new Uint8Array(200_000).fill(0x61);
  // keeps the first batch from being text, so the decoder has not started when it gets the mark
  payload[0] = 0xff;
  payload.set([0xef, 0xbb, 0xbf], 0x8000);
  const flightData = await renderFlightData(bytesToStream(payload));
  expect(await new Blob(flightData).bytes()).toEqual(payload);
});

test('delivers large multibyte text as text before binary data', async () => {
  // the leading "a" puts every offset that is a multiple of 4 inside a character
  const text = 'a' + '\u{1f600}'.repeat(50_000);
  const payload = new Uint8Array([...new TextEncoder().encode(text), 0xff]);
  const flightData = await renderFlightData(bytesToStream(payload));
  expect(await new Blob(flightData).bytes()).toEqual(payload);
  expect(flightData.slice(0, -1).every((data) => typeof data === 'string')).toBe(true);
});

test('delivers a character that arrives in two parts', async () => {
  // the second part starts with the header of its own row, as in a stream of bytes
  const parts = [new Uint8Array([0x31, 0x3a, 0xe3, 0x81]), new Uint8Array([0x31, 0x3a, 0x82])];
  const rscStream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const part = parts.shift();
      if (part) {
        controller.enqueue(part);
        await new Promise((resolve) => setTimeout(resolve, 10));
      } else {
        controller.close();
      }
    },
  });
  const flightData = await renderFlightData(rscStream);
  expect(await new Blob(flightData).bytes()).toEqual(
    new Uint8Array([0x31, 0x3a, 0xe3, 0x81, 0x31, 0x3a, 0x82]),
  );
});

test('creates the state of a client enhancer for each render', async () => {
  let count = 0;
  mocks.clientEnhancer.mockImplementation((next) => {
    const id = ++count;
    return (options) => <div id={`app-${id}`}>{next(options)}</div>;
  });
  mocks.createFromReadableStream.mockImplementation(async () => <p>html</p>);
  expect(await renderHtml()).toContain('<div id="app-1"><p>html</p></div>');
  expect(await renderHtml()).toContain('<div id="app-2"><p>html</p></div>');
});
