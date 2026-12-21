// The Worker entry for `waku dev`, set as `main` in waku.config.ts.
// It mirrors ../worker.ts, with Waku's source entry in place of the build.
export { Counter } from './counter.js';
export { default } from './waku.server.js';
