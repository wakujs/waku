import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

test('exits with code 1 and shows usage for an unknown command', () => {
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  const { status, stderr, stdout } = spawnSync(
    process.execPath,
    ['--experimental-strip-types', cli, 'biuld'],
    { encoding: 'utf8' },
  );

  expect(stderr).toContain('Unknown command: biuld');
  expect(stdout).toContain('Usage: waku');
  expect(status).toBe(1);
});
