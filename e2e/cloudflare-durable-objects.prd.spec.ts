import { expect } from '@playwright/test';
import { prepareNormalSetup, test } from './utils.js';

const startApp = prepareNormalSetup('cloudflare-durable-objects');

test.describe('cloudflare durable objects', () => {
  let port: number;
  let stopApp: () => Promise<void>;

  test.beforeAll(async () => {
    ({ port, stopApp } = await startApp('PRD', {
      // Its own inspector port, so it can run next to the cloudflare-adapter spec.
      cmd: 'npx wrangler dev --inspector-port 0',
      portFlag: '--port',
    }));
  });

  test.afterAll(async () => {
    await stopApp();
  });

  test('calls a Durable Object from a page', async ({ page }) => {
    await page.goto(`http://localhost:${port}/`);
    const count = page.getByTestId('count');
    await expect(count).toHaveText(/^COUNT=\d+$/);
    const first = Number((await count.textContent())!.slice('COUNT='.length));
    await page.reload();
    await expect(count).toHaveText(`COUNT=${first + 1}`);
  });
});
