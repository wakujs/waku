import { expect } from '@playwright/test';
import { prepareNormalSetup, test, waitForHydration } from './utils.js';

const startApp = prepareNormalSetup('client-enhancer');

test.describe('client-enhancer', () => {
  let port: number;
  let stopApp: () => Promise<void>;

  test.beforeAll(async ({ mode }) => {
    ({ port, stopApp } = await startApp(mode));
  });

  test.afterAll(async () => {
    await stopApp();
  });

  for (const path of ['/', '/dynamic']) {
    test(`provides the same context in the server HTML and the browser at ${path}`, async ({
      page,
      request,
    }) => {
      const response = await request.get(`http://localhost:${port}${path}`);
      expect(response.status()).toBe(200);
      const html = await response.text();
      expect(html).toContain('data-testid="labels">outer inner</p>');
      expect(html).toContain('data-testid="package-value">provided</p>');

      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`http://localhost:${port}${path}`);
      await waitForHydration(page);
      await expect(page.getByTestId('labels')).toHaveText('outer inner');
      await expect(page.getByTestId('package-value')).toHaveText('provided');
      expect(errors).toEqual([]);
    });
  }

  test('wraps RSC requests in the order of the providers', async ({ page }) => {
    await page.goto(`http://localhost:${port}/`);
    await waitForHydration(page);
    await page.evaluate(() => {
      (globalThis as { __RSC_REQUESTS__?: string[] }).__RSC_REQUESTS__ = [];
    });
    await page.getByRole('link', { name: 'Dynamic page' }).click();
    await expect(page.getByRole('heading', { name: 'Dynamic page' })).toBeVisible();
    expect(
      await page.evaluate(() =>
        (globalThis as { __RSC_REQUESTS__?: string[] }).__RSC_REQUESTS__?.slice(0, 3),
      ),
    ).toEqual(['package', 'outer', 'inner']);
  });
});
