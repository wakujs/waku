import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { prepareNormalSetup, test, waitForHydration } from './utils.js';

const startApp = prepareNormalSetup('vite-root', { distDir: 'app/dist' });

test.describe(`vite-root`, () => {
  let port: number;
  let stopApp: () => Promise<void>;
  let fixtureDir: string;
  let serverOutput = '';

  test.beforeAll(async ({ mode }) => {
    ({ port, stopApp, fixtureDir } = await startApp(mode, {
      onServerOutput: (data) => {
        serverOutput += data;
      },
    }));
  });

  test.afterAll(async () => {
    await stopApp();
  });

  test('serves the app in vite.root', async ({ page, request }) => {
    await page.goto(`http://localhost:${port}/`);
    await waitForHydration(page);
    await expect(page.getByTestId('private-file')).toHaveText('private file');
    await expect(page.getByTestId('env-file')).toHaveText('env file');
    await page.getByTestId('increment').click();
    await expect(page.getByTestId('increment')).toHaveText('1');

    const res = await request.get(`http://localhost:${port}/public.txt`);
    expect(await res.text()).toBe('public file');
  });

  test('uses index.html in vite.root', async ({ request }) => {
    const res = await request.get(`http://localhost:${port}/no-ssr`);
    expect(await res.text()).toContain('name="index-html-in-vite-root"');
  });

  test('restarts on edits of the config and .env outside vite.root', { tag: '@dev' }, async () => {
    const configFile = join(fixtureDir, 'waku.config.ts');
    const envFile = join(fixtureDir, '.env');
    const config = readFileSync(configFile, 'utf8');
    const env = readFileSync(envFile, 'utf8');
    // `writeFileSync` empties the file first, and a server that reads it then restarts twice
    const replaceFile = (file: string, content: string) => {
      writeFileSync(`${file}.new`, content);
      renameSync(`${file}.new`, file);
    };
    const countStarts = () => serverOutput.split('ready: Listening on ').length - 1;
    try {
      replaceFile(configFile, `${config}\n`);
      await expect.poll(countStarts).toBe(2);
      replaceFile(envFile, `${env}\n`);
      await expect.poll(countStarts).toBe(3);
      replaceFile(configFile, config.replace("root: 'app'", "root: 'app', envDir: '.'"));
      await expect.poll(countStarts).toBe(4);
      replaceFile(envFile, env);
      await expect.poll(countStarts).toBe(5);
    } finally {
      replaceFile(configFile, config);
      replaceFile(envFile, env);
    }
  });
});
