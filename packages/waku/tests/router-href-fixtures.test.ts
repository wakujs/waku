import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const tsc = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url));

test.each(['generated', 'manual', 'local'])(
  'href factory types compile with %s route metadata',
  { timeout: 60_000 },
  (mode) => {
    const configPath = fileURLToPath(
      new URL(`./fixtures/router-href-${mode}-types/tsconfig.json`, import.meta.url),
    );
    const { status, stdout } = spawnSync(process.execPath, [tsc, '--project', configPath], {
      encoding: 'utf8',
    });
    expect(status, stdout).toBe(0);
  },
);
