import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import buildEnhancer from '../src/adapters/vercel-build-enhancer.js';
import type { BuildOptions } from '../src/adapters/vercel-build-enhancer.js';

const options: BuildOptions = {
  assetsDir: 'assets',
  distDir: 'dist',
  rscBase: 'RSC',
  privateDir: 'private',
  basePath: '/',
  DIST_PUBLIC: 'public',
  serverless: true,
};
const publicDir = path.join('dist', 'public');
const outputDir = path.join('.vercel', 'output');

const cwd = process.cwd();

beforeEach(() => {
  process.chdir(mkdtempSync(path.join(tmpdir(), 'waku-vercel-')));
});

afterEach(() => {
  process.chdir(cwd);
});

test('the output holds nothing from the previous build', async () => {
  const build = await buildEnhancer(async () => {});
  mkdirSync(publicDir, { recursive: true });
  writeFileSync(path.join(publicDir, 'a.html'), '');
  await build(undefined, options);
  expect(readdirSync(outputDir)).toEqual([
    'config.json',
    'functions',
    'static',
  ]);

  rmSync(path.join(publicDir, 'a.html'));
  writeFileSync(path.join(publicDir, 'b.html'), '');
  await build(undefined, { ...options, serverless: false });
  expect(readdirSync(outputDir)).toEqual(['config.json', 'static']);
  expect(readdirSync(path.join(outputDir, 'static'))).toEqual(['b.html']);
});

test('the function runs on Node.js 24', async () => {
  const build = await buildEnhancer(async () => {});
  mkdirSync(publicDir, { recursive: true });
  await build(undefined, options);
  const vcConfig = JSON.parse(
    readFileSync(
      path.join(outputDir, 'functions', 'RSC.func', '.vc-config.json'),
      'utf8',
    ),
  );
  expect(vcConfig.runtime).toBe('nodejs24.x');
});
