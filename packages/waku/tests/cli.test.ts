import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, onTestFinished, test } from 'vitest';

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

test('generates the route types in vite.root', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'waku-typegen-'));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(path.join(cwd, 'waku.config.js'), `export default { vite: { root: 'app' } };`);
  mkdirSync(path.join(cwd, 'app/src/pages'), { recursive: true });
  writeFileSync(path.join(cwd, 'app/src/pages/index.tsx'), 'export default () => null;');

  const { status } = spawnSync(process.execPath, [cli, 'router', 'typegen'], { cwd });

  expect(status).toBe(0);
  expect(existsSync(path.join(cwd, 'app/src/pages.gen.ts'))).toBe(true);
});
