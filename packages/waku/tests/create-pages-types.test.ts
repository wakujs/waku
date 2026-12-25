import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const tsc = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url));

test('createPages route types compile without circular inference', () => {
  const mainDts = fileURLToPath(new URL('../dist/main.d.ts', import.meta.url));
  if (!existsSync(mainDts)) {
    throw new Error('Run `pnpm -F waku run compile` before this test.');
  }
  const configPath = fileURLToPath(
    new URL('./fixtures/create-pages-types/tsconfig.json', import.meta.url),
  );
  const { status, stdout } = spawnSync(process.execPath, [tsc, '--project', configPath], {
    encoding: 'utf8',
  });
  expect(status, stdout).toBe(0);
});
