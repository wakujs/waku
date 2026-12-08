import type { RenderHtml, RenderHtmlFallback, RenderRsc } from '../types.js';
import { ETAGS_ID } from '../utils-isomorphic/etags.js';
import { getDigestIfRenderCancellation } from '../utils-isomorphic/render-cancellation.js';
import { renderWithWeakPromises } from './weak-promise-stream.js';

const HTML_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'private, no-store',
};

const validateRscElementIds = (elements: Record<string, unknown>) => {
  for (const id of Object.keys(elements)) {
    if (id.startsWith('_')) {
      throw new Error(
        `RSC element IDs starting with "_" are reserved for Waku internals: ${id}`,
      );
    }
  }
};

export function createRenderUtils({
  temporaryReferences,
  renderToReadableStream,
  loadSsrEntryModule,
  buildId,
  createDebugChannel,
  debugId,
  onError: reportError,
}: {
  temporaryReferences: unknown;
  renderToReadableStream: (
    data: unknown,
    options?: object,
    extraOptions?: object,
  ) => ReadableStream;
  loadSsrEntryModule: () => Promise<
    typeof import('../vite-entries/entry.ssr.js')
  >;
  buildId: string;
  createDebugChannel?:
    | (() => {
        readable: ReadableStream<Uint8Array>;
        writable: WritableStream<Uint8Array>;
      })
    | undefined;
  debugId?: string | undefined;
  onError: (e: unknown) => void;
}): {
  renderRsc: RenderRsc;
  renderHtml: RenderHtml;
  renderHtmlFallback: RenderHtmlFallback;
} {
  const onError = (error: unknown): string | undefined => {
    const digest = getDigestIfRenderCancellation(error);
    if (digest) {
      return digest;
    }
    reportError(error);
  };

  return {
    async renderRsc(elements, options) {
      validateRscElementIds(elements);
      const data: Record<string, unknown> = buildId
        ? { ...elements, _buildId: buildId }
        : { ...elements };
      if (options && 'value' in options) {
        data._value = options.value;
      }
      if (options?.etags && Object.keys(options.etags).length) {
        data[ETAGS_ID] = options.etags;
      }
      return renderWithWeakPromises(data, (model) =>
        renderToReadableStream(
          model,
          {
            temporaryReferences,
            onError,
            debugChannel: createDebugChannel?.(),
          },
          {
            onClientReference(metadata: {
              id: string;
              name: string;
              deps: { js: string[]; css: string[] };
            }) {
              options?.unstable_clientModuleCallback?.(metadata.deps.js);
            },
          },
        ),
      );
    },
    async renderHtml(elementsStream, html, options) {
      const { INTERNAL_renderHtmlStream: renderHtmlStream } =
        await loadSsrEntryModule();

      const rscHtmlStream = renderToReadableStream(html, { onError });
      const htmlResult = await renderHtmlStream(elementsStream, rscHtmlStream, {
        rscPath: options.rscPath,
        formState: options.formState as never,
        nonce: options.nonce,
        extraScriptContent: options.unstable_extraScriptContent,
        debugId,
        onError,
      });
      return new Response(htmlResult.stream, {
        status: htmlResult.status || options.status || 200,
        headers: HTML_HEADERS,
      });
    },
    async renderHtmlFallback(options) {
      const { INTERNAL_renderHtmlFallback: renderHtmlFallback } =
        await loadSsrEntryModule();
      const html = await renderHtmlFallback({
        nonce: options?.nonce,
        extraScriptContent: options?.unstable_extraScriptContent,
      });
      return new Response(html, { headers: HTML_HEADERS });
    },
  };
}
