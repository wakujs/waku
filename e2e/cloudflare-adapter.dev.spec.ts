import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { prepareNormalSetup, test } from './utils.js';

const startApp = prepareNormalSetup('cloudflare-adapter');

test.describe('cloudflare adapter', () => {
  let port: number;
  let stopApp: () => Promise<void>;
  let fixtureDir: string;
  let serverOutput = '';

  test.beforeAll(async () => {
    ({ port, stopApp, fixtureDir } = await startApp('DEV', {
      onServerOutput: (data) => {
        serverOutput += data;
      },
    }));
  });

  test.afterAll(async () => {
    await stopApp();
  });

  test('getEnv reads the worker env', async ({ page }) => {
    await page.goto(`http://localhost:${port}/`);
    await expect(page.getByTestId('waku-env')).toHaveText('GREETING=hello');
  });

  test('upgrades to a WebSocket when a middleware prepared a header', async ({ page }) => {
    const response = await page.goto(`http://localhost:${port}/`);
    expect(response?.headers()['x-frame-options']).toBe('DENY');
    const echoed = await page.evaluate(
      (url) =>
        new Promise((resolve) => {
          const socket = new WebSocket(url);
          socket.onopen = () => socket.send('hello');
          socket.onmessage = (event) => resolve(event.data);
          socket.onerror = () => resolve('error');
        }),
      `ws://localhost:${port}/socket`,
    );
    expect(echoed).toBe('hello');
  });

  test('runs queue handlers', async ({ request }) => {
    const url = `http://localhost:${port}/queue`;
    const response = await request.post(url, { data: 'hello' });
    expect(response.ok()).toBe(true);

    await expect.poll(async () => (await request.get(url)).text()).toBe('hello');
  });

  test('keeps serving after a config edit restarts the server', async ({ request }) => {
    const configFile = join(fixtureDir, 'waku.config.ts');
    const config = readFileSync(configFile, 'utf8');
    serverOutput = '';
    writeFileSync(configFile, `${config}\n`);
    try {
      await expect.poll(() => serverOutput, { timeout: 10_000 }).toContain('ready: Listening');
      await expect(async () => {
        const response = await request.get(`http://localhost:${port}/`);
        expect(response.ok()).toBe(true);
      }).toPass({ timeout: 10_000 });
    } finally {
      writeFileSync(configFile, config);
    }
  });
});
