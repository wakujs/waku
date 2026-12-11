import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import { describe, expect, test } from 'vitest';
import { middlewareRunner, rscMiddleware } from '../src/lib/hono/middleware.js';

describe('rscMiddleware', () => {
  test('merges headers a middleware prepared before next into the response, whose own headers win', async () => {
    const app = new Hono();
    app.use(async (c, next) => {
      c.header('x-frame-options', 'DENY');
      c.header('cache-control', 'public');
      c.header('set-cookie', 'theme=dark');
      c.status(201);
      await next();
    });
    app.use(
      rscMiddleware({
        processRequest: async () =>
          new Response('page', {
            status: 404,
            statusText: 'Missing',
            headers: {
              'cache-control': 'private, no-store',
              'set-cookie': 'session=1',
            },
          }),
      }),
    );

    const res = await app.request('http://example.com/');

    expect(res.status).toBe(404);
    expect(res.statusText).toBe('Missing');
    expect(await res.text()).toBe('page');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.getSetCookie()).toEqual(['theme=dark', 'session=1']);
  });

  test('merges the same way after hono/cors read c.res before next', async () => {
    const app = new Hono();
    app.use(cors());
    app.use(async (c, next) => {
      c.header('cache-control', 'public');
      c.header('set-cookie', 'theme=dark');
      await next();
    });
    app.use(
      rscMiddleware({
        processRequest: async () =>
          new Response('page', {
            headers: {
              'cache-control': 'private, no-store',
              'set-cookie': 'session=1',
            },
          }),
      }),
    );

    const res = await app.request('http://example.com/');

    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.getSetCookie()).toEqual(['theme=dark', 'session=1']);
  });

  test('lets a middleware that read c.res before next set a header on a redirect after it', async () => {
    const app = new Hono();
    app.use(async (c, next) => {
      void c.res;
      await next();
      c.res.headers.set('x-custom', 'value');
    });
    app.use(
      rscMiddleware({
        processRequest: async () =>
          Response.redirect('https://example.com/next', 302),
      }),
    );

    const res = await app.request('http://example.com/');

    expect(res.status).toBe(302);
    expect(res.headers.get('x-custom')).toBe('value');
  });

  test('returns the response itself when a middleware prepared a status and no header', async () => {
    const response = new Response('page');
    const app = new Hono();
    app.use(async (c, next) => {
      c.status(103);
      await next();
    });
    app.use(rscMiddleware({ processRequest: async () => response }));

    expect(await app.request('http://example.com/')).toBe(response);
  });
});

describe('middlewareRunner', () => {
  test('accepts modules typed as import.meta.glob returns them', async () => {
    const handler: MiddlewareHandler = async (c) => c.text('from middleware');
    const modules: Record<string, () => Promise<unknown>> = {
      '/src/middleware/text.ts': async () => ({ default: () => handler }),
    };
    const app = new Hono();
    app.use(middlewareRunner(modules, { app }));
    app.get('*', (c) => c.text('ok'));

    const res = await app.request('http://example.com/');

    expect(await res.text()).toBe('from middleware');
  });

  test('preserves response returned by a middleware module', async () => {
    const app = new Hono();
    app.use(
      middlewareRunner(
        {
          '/src/middleware/no-trailing-slash.ts': async () => ({
            default: () => async (c) =>
              c.redirect(new URL('/about', c.req.url).toString(), 301),
          }),
        },
        { app },
      ),
    );
    app.get('*', (c) => c.text('ok'));

    const res = await app.request('http://example.com/about/');

    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('http://example.com/about');
  });

  test('preserves response returned by an inner middleware module', async () => {
    const app = new Hono();
    app.use(
      middlewareRunner(
        {
          '/src/middleware/outer.ts': async () => ({
            default: () => async (_c, next) => {
              await next();
            },
          }),
          '/src/middleware/no-trailing-slash.ts': async () => ({
            default: () => async (c) =>
              c.redirect(new URL('/about', c.req.url).toString(), 301),
          }),
        },
        { app },
      ),
    );
    app.get('*', (c) => c.text('ok'));

    const res = await app.request('http://example.com/about/');

    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('http://example.com/about');
  });

  test('shows an outer middleware the response an inner one returned', async () => {
    const app = new Hono();
    let observedStatus: number | undefined;
    app.use(
      middlewareRunner(
        {
          '/src/middleware/logger.ts': async () => ({
            default: () => async (c, next) => {
              await next();
              observedStatus = c.res.status;
            },
          }),
          '/src/middleware/no-trailing-slash.ts': async () => ({
            default: () => async (c) =>
              c.redirect(new URL('/about', c.req.url).toString(), 301),
          }),
        },
        { app },
      ),
    );
    app.get('*', (c) => c.text('ok'));

    await app.request('http://example.com/about/');

    expect(observedStatus).toBe(301);
  });

  test('keeps inner response even if outer middleware returns after next', async () => {
    const app = new Hono();
    app.use(
      middlewareRunner(
        {
          '/src/middleware/outer.ts': async () => ({
            default: () => async (_c, next) => {
              await next();
              return new Response('outer', { status: 202 });
            },
          }),
          '/src/middleware/inner.ts': async () => ({
            default: () => async () => new Response('inner', { status: 201 }),
          }),
        },
        { app },
      ),
    );
    app.get('*', (c) => c.text('ok'));

    const res = await app.request('http://example.com/about/');

    expect(res.status).toBe(201);
    expect(await res.text()).toBe('inner');
  });

  test('passes { app } to each middleware module factory', async () => {
    const app = new Hono();
    let receivedApp: unknown;
    app.use(
      middlewareRunner(
        {
          '/src/middleware/probe.ts': async () => ({
            default: ({ app }) => {
              receivedApp = app;
              return async (_c, next) => {
                await next();
              };
            },
          }),
        },
        { app },
      ),
    );
    app.get('*', (c) => c.text('ok'));

    await app.request('http://example.com/');

    expect(receivedApp).toBe(app);
  });
});
