// The Worker entry for production, set as `main` in wrangler.jsonc.
// Waku's build only exports its request handler, so this file exports the
// Durable Object classes next to it. Run `waku build` before Wrangler.
export { Counter } from './src/counter.js';
// eslint-disable-next-line import/no-unresolved -- written by `waku build`
export { default } from './dist/server/index.js';
