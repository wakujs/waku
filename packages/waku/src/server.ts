import { renderToReadableStream } from 'react-server-dom-webpack/server.edge';
import type { Handlers } from './lib/types.js';
import { sanitizeLog } from './lib/utils-isomorphic/log.js';
import { getDigestIfRenderCancellation } from './lib/utils-isomorphic/render-cancellation.js';
import { bytesToStream, streamToBytes } from './lib/utils-isomorphic/stream.js';

export { getEnv } from './lib/env.js';

export async function serializeRsc(element: unknown): Promise<Uint8Array> {
  return streamToBytes(
    renderToReadableStream(
      element,
      {},
      {
        onError: (e: unknown) => {
          const digest = getDigestIfRenderCancellation(e);
          if (digest) {
            return digest;
          }
          console.error('Error during rendering:', sanitizeLog(e));
        },
      },
    ),
  );
}

/**
 * Decodes bytes from `serializeRsc` into a value to render again. Server
 * functions in it can be rendered but not called on the server.
 */
export async function deserializeRsc(bytes: Uint8Array): Promise<unknown> {
  // Lazy import to keep the RSC client runtime out of the rsc startup graph.
  const { createFromReadableStream } = await import('@vitejs/plugin-rsc/react/rsc/client');
  return createFromReadableStream(bytesToStream(bytes), {}, { preserveServerReferences: true });
}

/**
 * Takes Waku's server handlers and returns new ones, to change the input, the
 * rendering utilities, the response or the build. Return `{ ...handlers }` with
 * the changes, so that the other handlers are kept.
 *
 * Waku applies the default export of `<package>/server-enhancer` for each package
 * in the `unstable_extensions` config option, and then of each
 * `extensions/<name>/server-enhancer` file in `srcDir`. The first one is the
 * outermost. An app with its own `waku.server` file applies enhancers there.
 *
 * An enhancer runs outside the router's request context, so read the request
 * from `input.req`. `handleRequest` does not run for prerendered files in
 * production, and `handleBuild` runs once for the whole build, without a request.
 *
 * @example
 * const requestDataEnhancer: Unstable_ServerEnhancer = (handlers) => ({
 *   ...handlers,
 *   handleRequest: (input, utils) =>
 *     runWithRequestData({ country: input.req.headers.get('cf-ipcountry') }, () =>
 *       handlers.handleRequest(input, utils),
 *     ),
 * });
 */
export type Unstable_ServerEnhancer = (handlers: Handlers) => Handlers;
