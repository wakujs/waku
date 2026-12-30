import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type Rolldown, build } from 'vite';
import { expect, onTestFinished, test } from 'vitest';
import { htmlShellPlugin } from '../src/lib/vite-plugins/html-shell.js';

test('builds a default index.html when the root has none', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'waku-html-shell-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));

  const { output } = (await build({
    root,
    configFile: false,
    logLevel: 'silent',
    build: { write: false },
    plugins: [htmlShellPlugin()],
  })) as Rolldown.RolldownOutput;

  expect(output.map((file) => file.fileName)).toContain('index.html');
});
