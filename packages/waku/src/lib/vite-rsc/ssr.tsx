import { type ReactNode, use } from 'react';
import {
  createFromReadableStream as createFromReadableStreamBase,
  getClientEntryUrl,
} from '@vitejs/plugin-rsc/ssr';
import type { ReactFormState } from 'react-dom/client';
import { renderToReadableStream } from 'react-dom/server.edge';
import { injectRSCPayload } from 'rsc-html-stream/server';
import clientEnhancer from 'virtual:vite-rsc-waku/client-enhancer';
import htmlShell from 'virtual:vite-rsc-waku/html-shell';
import htmlTransform from 'virtual:vite-rsc-waku/html-transform';
// src/lib must not import from outside itself. Exception: SSR must share Minimal's slot context and payload adoption.
import { INTERNAL_ServerRoot, INTERNAL_adoptElements } from '../../minimal/client-runtime.js';
import { hasRenderCancellationDigest } from '../utils-isomorphic/render-cancellation.js';
import { batchReadableStream } from '../utils-isomorphic/stream.js';
import {
  DEBUG_CHANNEL_SETTLE_MS,
  createBootstrapScriptContent,
  createHtmlFallback,
  getBootstrapPreamble,
} from '../utils-server/ssr.js';

const createFromReadableStream = <T,>(stream: ReadableStream<Uint8Array>): Promise<T> => {
  return createFromReadableStreamBase<T>(
    import.meta.env.DEV
      ? stream.pipeThrough(
          new TransformStream({
            flush: () => new Promise((r) => setTimeout(r, DEBUG_CHANNEL_SETTLE_MS)),
          }),
        )
      : stream,
  );
};

type RenderHtmlStream = (
  rscStream: ReadableStream<Uint8Array>,
  rscHtmlStream: ReadableStream<Uint8Array>,
  options: {
    formState: ReactFormState | undefined;
    nonce: string | undefined;
    extraScriptContent: string | undefined;
    debugId: string | undefined;
    onError: (e: unknown) => string | undefined;
  },
) => Promise<{ stream: ReadableStream; status: number | undefined }>;

type RscElementsPayload = Record<string, unknown>;
type RscHtmlPayload = ReactNode;

export const renderHtmlStream: RenderHtmlStream = async (rscStream, rscHtmlStream, options) => {
  const [stream1, stream2] = rscStream.tee();

  let elementsPromise: Promise<RscElementsPayload>;
  let htmlPromise: Promise<RscHtmlPayload>;

  const SsrRoot = () => {
    // Decode inside the SSR component so that React DOM can preinit and preload: https://github.com/facebook/react/pull/31799#discussion_r1886166075
    if (!elementsPromise) {
      // Promise.resolve: the Flight thenable's then() returns nothing.
      elementsPromise = Promise.resolve(createFromReadableStream<RscElementsPayload>(stream1)).then(
        INTERNAL_adoptElements,
      );
      // Avoid unhandledRejection if no Slot reads the payload; use() still gets the error.
      elementsPromise.catch(() => {});
    }
    htmlPromise ??= createFromReadableStream<RscHtmlPayload>(rscHtmlStream);
    return (
      <INTERNAL_ServerRoot elementsPromise={elementsPromise}>
        {use(htmlPromise)}
      </INTERNAL_ServerRoot>
    );
  };

  const app = clientEnhancer(() => <SsrRoot />)({ rscEnhancers: [] });

  const bootstrapScriptContent = createBootstrapScriptContent(getClientEntryUrl());
  let htmlStream: Awaited<ReturnType<typeof renderToReadableStream>>;
  let status: number | undefined;
  try {
    htmlStream = await renderToReadableStream(app, {
      bootstrapScriptContent:
        getBootstrapPreamble({
          hydrate: true,
          initialRsc: true,
          debugId: options.debugId,
        }) +
        bootstrapScriptContent +
        (options.extraScriptContent || ''),
      onError: options.onError,
      ...(options.nonce ? { nonce: options.nonce } : {}),
      ...(options.formState ? { formState: options.formState } : {}),
    });
  } catch (e) {
    status = hasRenderCancellationDigest(e) ? undefined : 500;
    // SSR empty html and go full CSR on browser, which can revive RSC errors.
    const ssrErrorRoot = (
      <html>
        <body></body>
      </html>
    );
    htmlStream = await renderToReadableStream(ssrErrorRoot, {
      bootstrapScriptContent:
        getBootstrapPreamble({
          hydrate: false,
          initialRsc: true,
          debugId: options.debugId,
        }) +
        bootstrapScriptContent +
        (options.extraScriptContent || ''),
      ...(options.nonce ? { nonce: options.nonce } : {}),
    });
  }
  let responseStream: ReadableStream<Uint8Array> = htmlStream.pipeThrough(
    injectRSCPayload(batchReadableStream(stream2), options.nonce ? { nonce: options.nonce } : {}),
  );
  if (htmlTransform) {
    responseStream = responseStream.pipeThrough(htmlTransform());
  }

  return { stream: responseStream, status };
};

export async function renderHtmlFallback(options?: Parameters<typeof createHtmlFallback>[2]) {
  return createHtmlFallback(htmlShell, getClientEntryUrl(), options);
}
