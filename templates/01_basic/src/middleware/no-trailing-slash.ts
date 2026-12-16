import type { MiddlewareHandler } from 'hono';

// Prerendered pages are served before middleware in production, so this does
// not redirect their URLs: https://waku.gg/guides/redirect-maps
const noTrailingSlash = (): MiddlewareHandler => async (c, next) => {
  const url = new URL(c.req.url);
  if (
    (c.req.method === 'GET' || c.req.method === 'HEAD') &&
    url.pathname !== '/' &&
    url.pathname.endsWith('/')
  ) {
    // A path-only location keeps the scheme the browser used behind a proxy,
    // and one leading slash keeps `//example.com/` on this site.
    const pathname = url.pathname.slice(0, -1).replace(/^\/+/, '/');
    return c.redirect(pathname + url.search, 301);
  }
  await next();
};

export default noTrailingSlash;
