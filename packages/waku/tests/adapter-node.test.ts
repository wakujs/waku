import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import adapter from '../src/adapters/node.js';

const { config } = vi.hoisted(() => ({
  config: { basePath: '/app/', distDir: '' },
}));

vi.mock('@vitejs/plugin-rsc/rsc/server', () => ({}));
vi.mock('virtual:vite-rsc-waku/build-metadata', () => ({
  buildMetadata: new Map([
    ['waku:immutableFiles', JSON.stringify(['assets/file-hash.txt'])],
  ]),
}));
vi.mock('virtual:vite-rsc-waku/config', () => ({ config, isBuild: true }));
vi.mock('waku/adapter-builders', () => import('../src/adapter-builders.js'));
vi.mock('waku/internals', () => import('../src/internals.js'));

test('sets immutable only for files the build marks immutable', async ({
  onTestFinished,
}) => {
  const distDir = mkdtempSync(path.join(tmpdir(), 'waku-node-'));
  onTestFinished(() => rmSync(distDir, { recursive: true, force: true }));
  config.distDir = distDir;
  const publicDir = path.join(distDir, 'public');
  mkdirSync(path.join(publicDir, 'assets'), { recursive: true });
  writeFileSync(path.join(publicDir, 'assets/file-hash.txt'), 'asset');
  writeFileSync(path.join(publicDir, 'assets/file.txt'), 'public file');

  const entry = adapter(
    { handleRequest: async () => null, handleBuild: async () => {} },
    {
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

  const asset = await head('assets/file-hash.txt');
  expect(asset.status).toBe(200);
  expect(asset.headers.get('cache-control')).toBe(
    'public, immutable, max-age=31536000',
  );
  const publicFile = await head('assets/file.txt');
  expect(publicFile.status).toBe(200);
  expect(publicFile.headers.get('cache-control')).toBeNull();
  const privateResponse = await head('assets/private.txt');
  expect(privateResponse.headers.get('cache-control')).toBe(
    'private, no-store',
  );
});

test('does not set immutable on a range request that cannot be satisfied', async ({
  onTestFinished,
}) => {
  const distDir = mkdtempSync(path.join(tmpdir(), 'waku-node-'));
  onTestFinished(() => rmSync(distDir, { recursive: true, force: true }));
  config.distDir = distDir;
  mkdirSync(path.join(distDir, 'public/assets'), { recursive: true });
  writeFileSync(path.join(distDir, 'public/assets/file-hash.txt'), 'asset');

  const entry = adapter({
    handleRequest: async () => null,
    handleBuild: async () => {},
  });
  const fetchRange = (range: string) =>
    entry.fetch(
      new Request('http://localhost/app/assets/file-hash.txt', {
        headers: { range },
      }),
    );

  const partial = await fetchRange('bytes=0-1');
  expect(partial.status).toBe(206);
  expect(partial.headers.get('cache-control')).toBe(
    'public, immutable, max-age=31536000',
  );
  // the file has 5 bytes, so no byte is in this range
  const unsatisfiable = await fetchRange('bytes=5-');
  expect(unsatisfiable.status).toBe(416);
  expect(unsatisfiable.headers.get('cache-control')).toBeNull();
});
