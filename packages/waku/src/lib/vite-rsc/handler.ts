import {
  createTemporaryReferenceSet,
  decodeAction,
  decodeFormState,
  decodeReply,
  loadServerAction,
  renderToReadableStream,
} from '@vitejs/plugin-rsc/rsc/server';
import { buildMetadata } from 'virtual:vite-rsc-waku/build-metadata';
import { config, isBuild } from 'virtual:vite-rsc-waku/config';
import {
  BUILD_METADATA_FILE,
  DIST_PUBLIC,
  DIST_SERVER,
  IMMUTABLE_FILES_METADATA,
} from '../constants.js';
import { setAllEnv } from '../env.js';
import type {
  CreateServerEntryAdapter,
  HandleBuild,
  HandleRequest,
  ProcessBuild,
  ProcessRequest,
} from '../types.js';
import { ETAGS_HEADER } from '../utils-isomorphic/etags.js';
import { sanitizeLog } from '../utils-isomorphic/log.js';
import { joinPath } from '../utils-isomorphic/path.js';
import { DEBUG_ID_HEADER } from '../utils-isomorphic/react-debug-channel.js';
import {
  hasRenderCancellationDigest,
  isRenderCancellation,
} from '../utils-isomorphic/render-cancellation.js';
import { encodeRscPath } from '../utils-isomorphic/rsc-path.js';
import { stringToStream } from '../utils-isomorphic/stream.js';
import { createRenderUtils } from '../utils-server/render.js';
import { parseRequestUrl } from '../utils-server/request-url.js';
import { getInput } from '../utils-server/request.js';

const loadSsrEntryModule = () => {
  // This is an API to communicate between two server environments `rsc` and `ssr`.
  // https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-rsc/README.md#importmetaviterscloadmodule
  return import.meta.viteRsc.loadModule<typeof import('../vite-entries/entry.ssr.js')>(
    'ssr',
    'index',
  );
};

const loadServerFunction = async (id: string) => {
  try {
    return await loadServerAction(id);
  } catch (error) {
    const [moduleId] = id.split('#');
    // the errors of @vitejs/plugin-rsc for a module or an export that does not exist
    if (
      error instanceof Error &&
      [
        `server reference not found '${id}'`,
        `server reference not found '${moduleId}'`,
        `[vite-rsc] invalid server reference '${moduleId}'`,
      ].includes(error.message)
    ) {
      return undefined;
    }
    throw error;
  }
};

const DEV_ERROR_HTML = `<!doctype html>
<title>Internal Server Error</title>
<body>Internal Server Error</body>
<script type="module">
import { createHotContext } from ${JSON.stringify(config.basePath + '@vite/client')};
const hot = createHotContext('/waku-dev-error');
hot.on('rsc:update', () => location.reload());
hot.send('waku:dev-error');
</script>`;

const toProcessRequest =
  (handleRequest: HandleRequest): ProcessRequest =>
  async (req) => {
    const temporaryReferences = createTemporaryReferenceSet();

    const debugId =
      (import.meta.env.DEV && req.headers.get(DEBUG_ID_HEADER.toLowerCase())) || undefined;
    const debugChannelRegistry = globalThis.__WAKU_DEBUG_CHANNEL_REGISTRY__;
    const [createDebugChannel, finishDebugChannel] =
      (debugId && debugChannelRegistry?.get(debugId)) || [];
    if (debugId) {
      debugChannelRegistry?.delete(debugId);
    }
    try {
      parseRequestUrl(new URL(req.url), config.basePath, config.rscBase);
    } catch {
      finishDebugChannel?.();
      return null;
    }

    const renderUtils = createRenderUtils({
      temporaryReferences,
      renderToReadableStream,
      loadSsrEntryModule,
      buildId: import.meta.env.WAKU_BUILD_ID ?? '',
      createDebugChannel,
      debugId,
      onError: (e) => {
        console.error('Error during rendering:', sanitizeLog(e));
      },
    });

    let res: Awaited<ReturnType<typeof handleRequest>>;
    let input: Parameters<HandleRequest>[0] | undefined;
    try {
      input = await getInput(
        req,
        config,
        temporaryReferences,
        decodeReply,
        decodeAction,
        decodeFormState,
        loadServerFunction,
      );
      res = await handleRequest(input, {
        ...renderUtils,
        loadBuildMetadata: async (key: string) => buildMetadata.get(key),
      });
    } catch (e) {
      if (isRenderCancellation(e) || hasRenderCancellationDigest(e)) {
        res =
          input?.type === 'rsc' || input?.type === 'call'
            ? await renderUtils.renderRsc({})
            : new Response(null, { status: 204 });
      } else if (e instanceof Response) {
        return e;
      } else {
        console.warn(sanitizeLog(e));
        // The caller of a server function handles its error
        if (import.meta.hot && e instanceof Error && input?.type !== 'call') {
          import.meta.hot.send('waku:dev-error', { message: e.message, stack: e.stack ?? '' });
          if (req.headers.get('accept')?.includes('text/html')) {
            return new Response(DEV_ERROR_HTML, {
              status: 500,
              headers: { 'content-type': 'text/html; charset=utf-8' },
            });
          }
        }
        return new Response('Internal Server Error', { status: 500 });
      }
    } finally {
      finishDebugChannel?.();
    }

    if (res instanceof ReadableStream) {
      return new Response(res, {
        headers: { 'cache-control': 'private, no-store', vary: ETAGS_HEADER },
      });
    }
    return res ?? null;
  };

const toProcessBuild =
  (handleBuild: HandleBuild): ProcessBuild =>
  async ({ emitFile, unstable_registerPrunableFile }) => {
    const errors: unknown[] = [];
    const renderUtils = createRenderUtils({
      temporaryReferences: undefined,
      renderToReadableStream,
      loadSsrEntryModule,
      buildId: import.meta.env.WAKU_BUILD_ID ?? '',
      onError: (e) => {
        errors.push(e);
      },
    });

    const getPublicFilePath = (fileName: string) => {
      if (fileName.includes('\\')) {
        throw new Error('fileName must not have a backslash: ' + fileName);
      }
      const filePath = joinPath(DIST_PUBLIC, fileName);
      if (!filePath.startsWith(DIST_PUBLIC + '/')) {
        throw new Error('fileName escapes the public directory: ' + fileName);
      }
      return filePath;
    };

    await handleBuild({
      renderRsc: renderUtils.renderRsc,
      renderHtml: renderUtils.renderHtml,
      rscPathToFileName: (rscPath) => joinPath(config.rscBase, encodeRscPath(rscPath)),
      saveBuildMetadata: async (key, value) => {
        buildMetadata.set(key, value);
      },
      generateFile: async (fileName, body) => {
        await emitFile(
          getPublicFilePath(fileName),
          typeof body === 'string' ? stringToStream(body) : body,
        );
      },
      generateDefaultHtml: async (fileName, options) => {
        const filePath = getPublicFilePath(fileName);
        const response = await renderUtils.renderHtmlFallback(options);
        await emitFile(filePath, response.body!);
      },
      unstable_registerPrunableFile,
    });
    if (errors.length) {
      throw new AggregateError(errors, 'Render errors occurred while prerendering');
    }
    await emitFile(
      joinPath(DIST_SERVER, BUILD_METADATA_FILE),
      stringToStream(
        `export const buildMetadata = new Map(${JSON.stringify(Array.from(buildMetadata))});`,
      ),
    );
  };

export const createServerEntryAdapter: CreateServerEntryAdapter = (fn) => (handlers, options) => {
  const processRequest = toProcessRequest(handlers.handleRequest);
  const processBuild = toProcessBuild(handlers.handleBuild);
  return fn(
    {
      handlers,
      processRequest,
      processBuild,
      unstable_setAllEnv: setAllEnv,
      immutableFiles: new Set(JSON.parse(buildMetadata.get(IMMUTABLE_FILES_METADATA) ?? '[]')),
      config,
      isBuild,
    },
    options,
  );
};
