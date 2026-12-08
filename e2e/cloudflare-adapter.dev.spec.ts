import { expect } from '@playwright/test';
import { prepareNormalSetup, test } from './utils.js';

const startApp = prepareNormalSetup('cloudflare-adapter');

test.describe('cloudflare adapter', () => {
  let port: number;
  let stopApp: () => Promise<void>;

  test.beforeAll(async () => {
    ({ port, stopApp } = await startApp('DEV'));
  });

  test.afterAll(async () => {
    await stopApp();
  });

  test('getEnv reads the worker env', async ({ page }) => {
    await page.goto(`http://localhost:${port}/`);
    await expect(page.getByTestId('waku-env')).toHaveText('GREETING=hello');
  });

  test('upgrades to a WebSocket when a middleware prepared a header', async ({
    page,
  }) => {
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

    await expect
      .poll(async () => (await request.get(url)).text())
      .toBe('hello');
  });
});
