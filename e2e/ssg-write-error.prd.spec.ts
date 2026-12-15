import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect } from '@playwright/test';
import { test } from './utils.js';

const execAsync = promisify(exec);
const waku = fileURLToPath(
  new URL('../packages/waku/dist/cli.js', import.meta.url),
);
const fixtureDir = fileURLToPath(
  new URL('./fixtures/ssg-write-error', import.meta.url),
);

test('build fails when a static file write fails with an open tee branch', async () => {
  const error = await execAsync(`node ${waku} build`, { cwd: fixtureDir }).then(
    () => {
      throw new Error('build should fail');
    },
    (e: { stderr: string }) => e,
  );
  expect(error.stderr).toContain('EISDIR');
});
