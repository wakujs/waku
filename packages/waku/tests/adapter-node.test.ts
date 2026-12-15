import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import adapter from '../src/adapters/node.js';

const { config } = vi.hoisted(() => ({
  config: { basePath: '/app/', distDir: '' },
}));

vi.mock('@vitejs/plugin-rsc/rsc/server', () => ({}));
vi.mock('virtual:vite-rsc-waku/build-metadata', () => ({}));
vi.mock('virtual:vite-rsc-waku/config', () => ({ config, isBuild: true }));
vi.mock('waku/adapter-builders', () => import('../src/adapter-builders.js'));
vi.mock('waku/internals', () => import('../src/internals.js'));

test('sets immutable only for static files in the configured assets directory', async ({
  onTestFinished,
}) => {
  const distDir = mkdtempSync(path.join(tmpdir(), 'waku-node-'));
  onTestFinished(() => rmSync(distDir, { recursive: true, force: true }));
  config.distDir = distDir;
  const publicDir = path.join(distDir, 'public');
  mkdirSync(path.join(publicDir, 'client-assets'), { recursive: true });
  writeFileSync(path.join(publicDir, 'client-assets/file.txt'), 'asset');
  writeFileSync(
    path.join(publicDir, 'client-assets/index.html'),
    '<h1>Page</h1>',
  );
  writeFileSync(path.join(publicDir, 'client-assets.txt'), 'public file');

  const entry = adapter(
    { handleRequest: async () => null, handleBuild: async () => {} },
    {
      assetsDir: 'client-assets',
      middlewareFns: [
        () => async (c) => {
          if (c.req.path.endsWith('/private.txt')) {
            c.header('cache-control', 'private, no-store');
          }
          return c.body(null, 200);
        },
      ],
    },
  );
  const head = (file: string) =>
    entry.fetch(
      new Request(`http://localhost/app/${file}`, { method: 'HEAD' }),
    );

  const asset = await head('client-assets/file.txt');
  expect(asset.status).toBe(200);
  expect(asset.headers.get('cache-control')).toBe(
    'public, immutable, max-age=31536000',
  );
  const html = await head('client-assets/');
  expect(html.status).toBe(200);
  expect(html.headers.get('content-type')).toMatch(/^text\/html\b/);
  expect(html.headers.get('cache-control')).toBeNull();
  const outside = await head('client-assets.txt');
  expect(outside.status).toBe(200);
  expect(outside.headers.get('cache-control')).toBeNull();
  const dynamic = await head('client-assets/dynamic.txt');
  expect(dynamic.status).toBe(200);
  expect(dynamic.headers.get('cache-control')).toBeNull();
  const privateResponse = await head('client-assets/private.txt');
  expect(privateResponse.headers.get('cache-control')).toBe(
    'private, no-store',
  );
});
