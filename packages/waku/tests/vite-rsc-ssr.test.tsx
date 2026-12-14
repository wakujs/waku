import { expect, test, vi } from 'vitest';
import { renderHtmlStream } from '../src/lib/vite-rsc/ssr.js';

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

test('does not leave a failed elements payload unhandled', async () => {
  const unhandled = vi.fn();
  process.on('unhandledRejection', unhandled);
  mocks.createFromReadableStream
    .mockReturnValueOnce({
      then: (_: unknown, reject: (e: unknown) => void) =>
        reject(new Error('elements failed')),
    })
    .mockReturnValueOnce(Promise.resolve(<p>html</p>));
  const { stream } = await renderHtmlStream(closed(), closed(), {
    rscPath: undefined,
    formState: undefined,
    nonce: undefined,
    extraScriptContent: undefined,
    debugId: undefined,
    onError: () => undefined,
  });
  await new Response(stream).text();
  await new Promise((resolve) => setTimeout(resolve));
  process.off('unhandledRejection', unhandled);
  expect(unhandled).not.toHaveBeenCalled();
});
