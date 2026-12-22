// The Worker entry, set as `main` in wrangler.jsonc. Durable Object classes
// have to be exported here, next to Waku's request handler.
export { Counter } from './counter';
export { default } from './waku.server';
