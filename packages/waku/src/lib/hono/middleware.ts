import type { Context, MiddlewareHandler } from 'hono';
import { every } from 'hono/combine';
import type { Hono } from 'hono/tiny';
import type { ProcessRequest } from '../types.js';

const hasPreparedHeaders = (c: Context) =>
  !c.newResponse(null, 200).headers.keys().next().done;

const withPreparedHeaders = (c: Context, res: Response) => {
  const { headers } = c.newResponse(null, {
    status: 200,
    headers: res.headers,
  });
  const merged = new Response(res.body, res);
  for (const key of [...merged.headers.keys()]) {
    merged.headers.delete(key);
  }
  for (const [key, value] of headers) {
    merged.headers.append(key, value);
  }
  return merged;
};

const replaceResponse = (c: Context, res: Response) => {
  c.res = undefined;
  c.res = res;
};

export function rscMiddleware({
  processRequest,
}: {
  processRequest: ProcessRequest;
}): MiddlewareHandler {
  return async (c, next) => {
    const req = c.req.raw;
    const res = await processRequest(req);
    if (res) {
      if (hasPreparedHeaders(c)) {
        replaceResponse(c, withPreparedHeaders(c, res));
      } else {
        c.res = res;
      }
      return;
    }
    await next();
  };
}

type MiddlewareModule = {
  default: (options: { app: Hono }) => MiddlewareHandler;
};

/**
 * Runs `src/middleware`-style modules as one Hono middleware, in the order of
 * `middlewareModules`. Each module default-exports a function that receives
 * `options` and returns a Hono middleware. The modules are imported once, on
 * the first request.
 *
 * @param middlewareModules Module loaders, such as the record
 *   `import.meta.glob(...)` returns.
 * @param options Passed to each module's default export.
 */
export function middlewareRunner(
  middlewareModules: Record<string, () => Promise<MiddlewareModule>>,
  options: { app: Hono },
): MiddlewareHandler;
export function middlewareRunner(
  middlewareModules: Record<string, () => Promise<unknown>>,
  options: { app: Hono },
): MiddlewareHandler;
export function middlewareRunner(
  middlewareModules: Record<string, () => Promise<unknown>>,
  options: { app: Hono },
): MiddlewareHandler {
  let handlerPromise: Promise<MiddlewareHandler> | undefined;
  return async (c, next) => {
    handlerPromise ??= Promise.all(
      Object.values(middlewareModules).map((m) =>
        m().then((mod) => (mod as MiddlewareModule).default(options)),
      ),
    ).then((handlers) => every(...handlers));
    const handler = await handlerPromise;
    await handler(c, next);
  };
}
