import type { ReactFormState } from 'react-dom/client';
import type { Config } from '../../config.js';
import type { HandleRequest } from '../types.js';
import { ETAGS_HEADER, parseClientEtags } from '../utils-isomorphic/etags.js';
import { isRenderCancellation } from '../utils-isomorphic/render-cancellation.js';
import { parseRequestUrl } from './request-url.js';

type HandleRequestInput = Parameters<HandleRequest>[0];

const invokeServerFunction = async (
  serverFunction: (...args: unknown[]) => unknown,
  args: unknown[],
) => {
  try {
    return await serverFunction(...args);
  } catch (error) {
    if (!isRenderCancellation(error)) {
      throw error;
    }
  }
};

const SERVER_REFERENCE_TAG = Symbol.for('react.server.reference');

const REFERENCE_CACHE_TAG = '$$cache=';

const isObjectPrototypeKey = (key: string) => key in Object.prototype;

const isServerReference = (
  value: unknown,
): value is (...args: unknown[]) => unknown =>
  typeof value === 'function' &&
  (value as { $$typeof?: unknown }).$$typeof === SERVER_REFERENCE_TAG;

const loadServerFunction = async (
  serverFunctionId: string,
  loadServerAction: (id: string) => Promise<unknown>,
) => {
  const [moduleId = ''] = serverFunctionId.split('#');
  if (
    moduleId.includes(REFERENCE_CACHE_TAG) ||
    isObjectPrototypeKey(moduleId)
  ) {
    return undefined;
  }
  const loaded = await loadServerAction(serverFunctionId);
  return isServerReference(loaded) ? loaded : undefined;
};

export async function getInput(
  req: Request,
  config: Omit<Required<Config>, 'vite'>,
  temporaryReferences: unknown,
  decodeReply: (body: string | FormData, options?: object) => Promise<unknown>,
  decodeAction: (body: FormData) => Promise<() => Promise<void>> | null,
  decodeFormState: (
    actionResult: unknown,
    body: FormData,
  ) => Promise<ReactFormState | undefined>,
  loadServerAction: (id: string) => Promise<unknown>,
) {
  const url = new URL(req.url);
  const parsed = parseRequestUrl(url, config.basePath, config.rscBase);
  const { pathname } = parsed;
  const etags = parseClientEtags(req.headers.get(ETAGS_HEADER));
  let input: HandleRequestInput;
  if (parsed.type !== 'http') {
    if (parsed.type === 'call') {
      validateSameOriginPost(req);
      const serverFunction = await loadServerFunction(
        parsed.serverFunctionId,
        loadServerAction,
      );
      if (!serverFunction) {
        throw new Response('Not Found', { status: 404 });
      }
      const args = await decodeRequestBody(
        req,
        decodeReply,
        temporaryReferences,
      );
      if (!Array.isArray(args)) {
        throw createBadRequest();
      }
      input = {
        type: 'call',
        fn: (...args) => invokeServerFunction(serverFunction, args),
        args,
        pathname,
        req,
        etags,
      };
    } else {
      let rscParams: unknown = url.searchParams;
      if (req.body) {
        validateSameOriginPost(req);
        rscParams = await decodeRequestBody(
          req,
          decodeReply,
          temporaryReferences,
        );
      }
      input = {
        type: 'rsc',
        rscPath: parsed.rscPath,
        rscParams,
        pathname,
        req,
        etags,
      };
    }
  } else if (req.method === 'POST') {
    const contentType = req.headers.get('content-type');
    if (
      typeof contentType === 'string' &&
      contentType.startsWith('multipart/form-data')
    ) {
      // possibly a no-js server action submission (progressive enhancement)
      let parsing:
        | Promise<
            | { action: true; formState: unknown }
            | { action: false; formData: FormData }
          >
        | undefined;
      input = {
        type: 'http',
        tryAction: () =>
          (parsing ??= (async () => {
            const formData = (await readRequestBody(req)) as FormData;
            let decodedAction: unknown;
            try {
              decodedAction = await decodeAction(formData);
            } catch {
              throw createBadRequest();
            }
            if (!isServerReference(decodedAction)) {
              return { action: false as const, formData };
            }
            validateSameOriginPost(req);
            const result = await invokeServerFunction(decodedAction, []);
            const formState = await decodeFormState(result, formData);
            return { action: true as const, formState };
          })()),
        pathname,
        req,
        etags,
      };
    } else {
      // POST API request
      input = {
        type: 'http',
        pathname,
        req,
        etags,
      };
    }
  } else {
    // SSR
    input = {
      type: 'http',
      pathname,
      req,
      etags,
    };
  }
  return input;
}

const validateSameOriginPost = (req: Request) => {
  if (req.method !== 'POST') {
    throw new Response('Method Not Allowed', { status: 405 });
  }
  const origin = req.headers.get('origin');
  if (origin) {
    if (origin === 'null') {
      throw new Response('Forbidden', { status: 403 });
    }
    const requestUrl = new URL(req.url);
    let originUrl: URL;
    try {
      originUrl = new URL(origin);
    } catch {
      throw new Response('Forbidden', { status: 403 });
    }
    if (
      originUrl.origin !== requestUrl.origin &&
      !(
        requestUrl.protocol === 'http:' &&
        originUrl.protocol === 'https:' &&
        originUrl.host === requestUrl.host
      )
    ) {
      throw new Response('Forbidden', { status: 403 });
    }
    const clientFacingProto = req.headers
      .get('x-forwarded-proto')
      ?.split(',')[0]
      ?.trim();
    if (originUrl.protocol === 'http:' && clientFacingProto === 'https') {
      throw new Response('Forbidden', { status: 403 });
    }
  } else if (req.headers.get('sec-fetch-site') === 'cross-site') {
    throw new Response('Forbidden', { status: 403 });
  }
};

const createBadRequest = () => new Response('Bad Request', { status: 400 });

const decodeRequestBody = async (
  req: Request,
  decodeReply: (body: string | FormData, options?: object) => Promise<unknown>,
  temporaryReferences: unknown,
) => {
  const body = await readRequestBody(req);
  try {
    return await decodeReply(body, { temporaryReferences });
  } catch {
    throw createBadRequest();
  }
};

const readRequestBody = async (req: Request) => {
  if (!req.body) {
    throw createBadRequest();
  }
  const contentType = req.headers.get('content-type');
  try {
    return await (contentType?.startsWith('multipart/form-data')
      ? req.formData()
      : req.text());
  } catch {
    throw createBadRequest();
  }
};
