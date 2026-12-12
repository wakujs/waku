import { type ReactNode, use } from 'react';
import {
  createFromReadableStream as createFromReadableStreamBase,
  getClientEntryUrl,
} from '@vitejs/plugin-rsc/ssr';
import { preloadModule } from 'react-dom';
import type { ReactFormState } from 'react-dom/client';
import { renderToReadableStream } from 'react-dom/server.edge';
import { injectRSCPayload } from 'rsc-html-stream/server';
import assetsManifest from 'virtual:vite-rsc/assets-manifest';
import htmlShell from 'virtual:vite-rsc-waku/html-shell';
import htmlTransform from 'virtual:vite-rsc-waku/html-transform';
// Layering rule: src/lib must not import src modules outside src/lib.
// Exception: SSR must share Minimal's slot context.
import { INTERNAL_ServerRoot } from '../../minimal/client-runtime.js';
import { hasRenderCancellationDigest } from '../utils-isomorphic/render-cancellation.js';
import { batchReadableStream } from '../utils-isomorphic/stream.js';
import {
  createBootstrapScriptContent,
  createHtmlFallback,
  getBootstrapPreamble,
} from '../utils-server/ssr.js';

type DecodeOptions = NonNullable<
  Parameters<typeof createFromReadableStreamBase>[1]
>;

const createPreloadManifest = (nonce: string) => ({
  moduleMap: new Proxy(
    {},
    {
      get(_, id: string | symbol) {
        if (typeof id !== 'string') {
          return undefined;
        }
        const cacheTag = id.indexOf('$$cache=');
        const referenceId = cacheTag < 0 ? id : id.slice(0, cacheTag);
        const deps = assetsManifest.clientReferenceDeps[referenceId];
        if (deps) {
          for (const href of deps.js) {
            preloadModule(href, {
              as: 'script',
              crossOrigin: '',
              nonce,
              ...(!assetsManifest.clientEntryDeps?.js.includes(href) && {
                fetchPriority: 'low',
              }),
            });
          }
        }
        return { __proto__: null, '*': { id, chunks: [] } };
      },
    },
  ),
});

const createFromReadableStream = <T,>(
  stream: ReadableStream<Uint8Array>,
  nonce: string | undefined,
): Promise<T> => {
  // DEV: hold the stream ~5s so React's late debug-channel chunks settle before close. https://github.com/wakujs/waku/pull/2154
  const input = import.meta.env.DEV
    ? stream.pipeThrough(
        new TransformStream({
          flush: () => new Promise((r) => setTimeout(r, 5000)),
        }),
      )
    : stream;
  if (nonce === undefined) {
    return createFromReadableStreamBase<T>(input);
  }
  // Vite forwards the manifest override to React but omits it from its public option type.
  const options: DecodeOptions & {
    serverConsumerManifest: ReturnType<typeof createPreloadManifest>;
  } = { serverConsumerManifest: createPreloadManifest(nonce) };
  return createFromReadableStreamBase<T>(input, options);
};

type RenderHtmlStream = (
  rscStream: ReadableStream<Uint8Array>,
  rscHtmlStream: ReadableStream<Uint8Array>,
  options: {
    rscPath: string | undefined;
    formState: ReactFormState | undefined;
    nonce: string | undefined;
    extraScriptContent: string | undefined;
    debugId: string | undefined;
    onError: (e: unknown) => string | undefined;
  },
) => Promise<{ stream: ReadableStream; status: number | undefined }>;

type RscElementsPayload = Record<string, unknown>;
type RscHtmlPayload = ReactNode;

// This code runs on `ssr` environment,
// i.e. it runs on server but without `react-server` condition.
// These utilities are used by `rsc` environment through
// `import.meta.viteRsc.loadModule` API.

export const renderHtmlStream: RenderHtmlStream = async (
  rscStream,
  rscHtmlStream,
  options,
) => {
  const [stream1, stream2] = rscStream.tee();

  let elementsPromise: Promise<RscElementsPayload>;
  let htmlPromise: Promise<RscHtmlPayload>;

  // deserialize RSC stream back to React VDOM
  const SsrRoot = () => {
    // RSC stream needs to be deserialized inside SSR component.
    // This is for ReactDomServer preinit/preload (e.g. client reference modulepreload, css)
    // https://github.com/facebook/react/pull/31799#discussion_r1886166075
    // FIXME unlike the client, this does not adopt the payload, so it keeps
    // its reserved keys and unstable_isImmutableElement reads no etags from it
    elementsPromise ??= createFromReadableStream<RscElementsPayload>(
      stream1,
      options.nonce,
    );
    htmlPromise ??= createFromReadableStream<RscHtmlPayload>(
      rscHtmlStream,
      options.nonce,
    );
    return (
      <INTERNAL_ServerRoot elementsPromise={elementsPromise}>
        {use(htmlPromise)}
      </INTERNAL_ServerRoot>
    );
  };

  // render html
  const bootstrapScriptContent =
    createBootstrapScriptContent(getClientEntryUrl());
  let htmlStream: Awaited<ReturnType<typeof renderToReadableStream>>;
  let status: number | undefined;
  try {
    htmlStream = await renderToReadableStream(<SsrRoot />, {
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
    injectRSCPayload(
      batchReadableStream(stream2),
      options.nonce ? { nonce: options.nonce } : {},
    ),
  );
  if (htmlTransform) {
    responseStream = responseStream.pipeThrough(htmlTransform());
  }

  return { stream: responseStream, status };
};

export async function renderHtmlFallback(
  options?: Parameters<typeof createHtmlFallback>[2],
) {
  return createHtmlFallback(htmlShell, getClientEntryUrl(), options);
}
