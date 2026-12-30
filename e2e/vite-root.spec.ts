import { readFileSync, rmSync, writeFileSync } from 'node:fs';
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
    const localEnvFile = join(fixtureDir, '.env.local');
    const config = readFileSync(configFile, 'utf8');
    const env = readFileSync(envFile, 'utf8');
    const countStarts = () => serverOutput.split('ready: Listening on ').length - 1;
    try {
      writeFileSync(configFile, `${config}\n`);
      await expect.poll(countStarts).toBe(2);
      writeFileSync(envFile, `${env}\n`);
      await expect.poll(countStarts).toBe(3);
      writeFileSync(configFile, config.replace("root: 'app'", "root: 'app', envDir: '.'"));
      await expect.poll(countStarts).toBe(4);
      // Chokidar reports only the first missing file in a folder that isn't watched
      writeFileSync(localEnvFile, '');
      await expect.poll(countStarts).toBeGreaterThan(4);
    } finally {
      rmSync(localEnvFile, { force: true });
      writeFileSync(configFile, config);
      writeFileSync(envFile, env);
    }
  });
});
