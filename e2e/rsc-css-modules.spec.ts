import { expect } from '@playwright/test';
import { prepareNormalSetup, test } from './utils.js';

const startApp = prepareNormalSetup('rsc-css-modules');

test.describe(`rsc-css-modules`, () => {
  let port: number;
  let stopApp: () => Promise<void>;

  test.beforeAll(async ({ mode }) => {
    ({ port, stopApp } = await startApp(mode));
  });

  test.afterAll(async () => {
    await stopApp();
  });

  test('css-modules classes', async ({ page }) => {
    await page.goto(`http://localhost:${port}/`);

    const wrapperClass = await page
      .getByTestId('app-wrapper')
      .getAttribute('class');
    expect(wrapperClass).toContain('wrapper');

    const appNameClass = await page
      .getByTestId('app-name')
      .getAttribute('class');
    expect(appNameClass).toContain('text');

    const clientcounterClass = await page
      .getByTestId('client-counter')
      .getAttribute('class');
    expect(clientcounterClass).toContain('counterWrapper');

    const incrementClass = await page
      .getByTestId('increment')
      .getAttribute('class');
    expect(incrementClass).toContain('counterButton');
  });

  test('caches only hashed files for a year', async ({ page, mode }) => {
    // eslint-disable-next-line playwright/no-skipped-test
    test.skip(mode === 'DEV', 'covers the production server only');
    await page.goto(`http://localhost:${port}/`);
    await expect(page.getByTestId('app-wrapper')).toBeVisible();
    const hrefs = await page
      .locator('link[rel="stylesheet"]')
      .evaluateAll((links) =>
        links.map((link) => (link as HTMLLinkElement).href),
      );
    expect(hrefs).not.toHaveLength(0);
    for (const href of hrefs) {
      const response = await page.request.head(href);
      expect(response.headers()['cache-control'], href).toBe(
        'public, immutable, max-age=31536000',
      );
    }
    const response = await page.request.head(
      `http://localhost:${port}/assets/mutable.txt`,
    );
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBeUndefined();
  });
});
