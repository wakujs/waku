import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const runCli = (...args: string[]) =>
  spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

test('exits with code 1 and shows usage for an unknown command', () => {
  const { status, stderr, stdout } = runCli('biuld');

  expect(stderr).toContain('Unknown command: biuld');
  expect(stdout).toContain('Usage: waku');
  expect(status).toBe(1);
});

test('exits with code 1 and shows usage for an unknown router subcommand', () => {
  const { status, stderr, stdout } = runCli('router', 'unknown');

  expect(stderr).toContain('Unknown router subcommand: unknown');
  expect(stdout).toContain('Usage: waku router <subcommand>');
  expect(status).toBe(1);
});

test('exits with code 0 and shows usage when no router subcommand is given', () => {
  const { status, stdout } = runCli('router');

  expect(stdout).toContain('Usage: waku router <subcommand>');
  expect(status).toBe(0);
});
