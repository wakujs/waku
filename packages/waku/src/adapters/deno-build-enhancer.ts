import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export type BuildOptions = { distDir: string };

const require = createRequire(import.meta.url);

const postBuild = async ({ distDir }: BuildOptions) => {
  const SERVE_JS = 'serve-deno.js';
  const hono =
    'jsr:@hono/hono@' + require('../../package.json').dependencies.hono;
  const honoDeno = 'jsr:@hono/deno@^1.0.5';
  const serveCode = `
import { Hono } from '${hono}';
import { serveStatic } from '${honoDeno}';

globalThis.__WAKU_DENO_ADAPTER_HONO__ = Hono;
globalThis.__WAKU_DENO_ADAPTER_SERVE_STATIC__ = serveStatic;

const { INTERNAL_runFetch } = await import('./server/index.js');

const env = Deno.env.toObject();
Deno.serve((req, ...args) => INTERNAL_runFetch(env, req, ...args));
`;
  writeFileSync(path.join(distDir, SERVE_JS), serveCode);
};

export default async function buildEnhancer(
  build: (utils: unknown, options: BuildOptions) => Promise<void>,
): Promise<typeof build> {
  return async (utils: unknown, options: BuildOptions) => {
    await build(utils, options);
    await postBuild(options);
  };
}
