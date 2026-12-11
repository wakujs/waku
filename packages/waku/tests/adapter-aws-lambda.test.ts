import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import adapter from '../src/adapters/aws-lambda.js';

vi.mock('@vitejs/plugin-rsc/rsc/server', () => ({}));
vi.mock('virtual:vite-rsc-waku/build-metadata', () => ({}));
vi.mock('virtual:vite-rsc-waku/config', () => ({
  config: { basePath: '/', distDir: 'dist' },
  isBuild: true,
}));
vi.mock('waku/adapter-builders', () => import('../src/adapter-builders.js'));
vi.mock('waku/internals', () => import('../src/internals.js'));

test.each([
  ['the project root', 'dist/public'],
  ['the build output', 'public'],
])(
  'serves static files when the working directory is %s',
  async (_, publicDir) => {
    const cwd = process.cwd();
    const root = mkdtempSync(path.join(tmpdir(), 'waku-aws-lambda-'));
    process.chdir(root);
    try {
      mkdirSync(publicDir, { recursive: true });
      writeFileSync(path.join(publicDir, 'file.txt'), 'asset');
      const entry = adapter({
        handleRequest: async () => null,
        handleBuild: async () => {},
      });
      const response = await entry.fetch(
        new Request('http://localhost/file.txt'),
      );
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('asset');
    } finally {
      process.chdir(cwd);
      rmSync(root, { recursive: true, force: true });
    }
  },
);
