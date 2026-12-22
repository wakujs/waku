import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import buildEnhancer from '../src/adapters/deno-build-enhancer.js';

test('the serve file imports hono from JSR at the range waku depends on, and serveStatic from @hono/deno', async () => {
  const { dependencies } = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf-8'),
  );
  const hono = 'jsr:@hono/hono@' + dependencies.hono;
  const distDir = mkdtempSync(path.join(tmpdir(), 'waku-deno-'));
  const build = await buildEnhancer(async () => {});
  await build(undefined, { distDir });
  const serveCode = readFileSync(path.join(distDir, 'serve-deno.js'), 'utf-8');
  expect(Array.from(serveCode.matchAll(/'(jsr:[^']+)'/g), (match) => match[1])).toEqual([
    hono,
    expect.stringMatching(/^jsr:@hono\/deno@/),
  ]);
});
