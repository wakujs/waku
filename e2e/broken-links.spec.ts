import { expect } from '@playwright/test';
import { prepareNormalSetup, test, waitForHydration } from './utils.js';

declare global {
  interface Window {
    __pushOutcome?: string;
  }
}

const startApp = prepareNormalSetup('broken-links');

test.describe('broken-links: normal server', () => {
  let port: number;
  let stopApp: () => Promise<void>;

  test.beforeAll(async ({ mode }) => {
    ({ port, stopApp } = await startApp(mode));
  });

  test.afterAll(async () => {
    await stopApp();
  });

  test.describe('server side navigation', () => {
    test('existing page', async ({ page }) => {
      // Go to an existing page
      await page.goto(`http://localhost:${port}/exists`);
      await waitForHydration(page);
      // The page renders its header
      await expect(page.getByRole('heading')).toHaveText('Existing page');
      // The page URL is correct
      expect(page.url()).toBe(`http://localhost:${port}/exists`);
      // Go back to the index page
      await page.getByRole('link', { name: 'Back' }).click();
      await expect(page.getByRole('heading')).toHaveText('Index');
    });

    test('missing page', async ({ page }) => {
      // Navigate to a non-existing page
      await page.goto(`http://localhost:${port}/broken`);
      await waitForHydration(page);
      // The page renders the custom 404.tsx
      await expect(page.getByRole('heading')).toHaveText('Custom not found');
      await expect(page).toHaveTitle('Custom Not Found Title');
      // The browsers URL remains the one that was navigated to
      expect(page.url()).toBe(`http://localhost:${port}/broken`);
      // Go back to the index page
      await page.getByRole('link', { name: 'Back' }).click();
      await expect(page.getByRole('heading')).toHaveText('Index');
    });

    test('a path that is not a route path', async ({ page }) => {
      const response = await page.goto(`http://localhost:${port}/exists///`);
      expect(response?.status()).toBe(404);
      await waitForHydration(page);
      await expect(page.getByRole('heading')).toHaveText('Custom not found');
      await expect(page).toHaveTitle('Custom Not Found Title');
      expect(page.url()).toBe(`http://localhost:${port}/exists///`);
      await page.getByRole('link', { name: 'Back' }).click();
      await expect(page.getByRole('heading')).toHaveText('Index');
      await page.goBack();
      await expect(page.getByRole('heading')).toHaveText('Custom not found');
      expect(page.url()).toBe(`http://localhost:${port}/exists///`);
    });

    test('redirect', async ({ page }) => {
      // Navigate to a page that redirects to an existing page
      await page.goto(`http://localhost:${port}/redirect`);
      await waitForHydration(page);
      // The page renders the target page
      await expect(page.getByRole('heading')).toHaveText('Existing page');
      // The browsers URL is the one of the target page
      expect(page.url()).toBe(`http://localhost:${port}/exists`);
      // Go back to the index page
      await page.getByRole('link', { name: 'Back' }).click();
      await expect(page.getByRole('heading')).toHaveText('Index');
    });

    test('broken redirect', async ({ page }) => {
      // Navigate to a page that redirects to a non-existing page
      await page.goto(`http://localhost:${port}/broken-redirect`);
      await waitForHydration(page);
      // The page renders the custom 404.tsx
      await expect(page.getByRole('heading')).toHaveText('Custom not found');
      await expect(page).toHaveTitle('Custom Not Found Title');
      // The browsers URL remains the one that was redirected to
      expect(page.url()).toBe(`http://localhost:${port}/broken`);
      // Go back to the index page
      await page.getByRole('link', { name: 'Back' }).click();
      await expect(page.getByRole('heading')).toHaveText('Index');
    });
  });

  test.describe('client side navigation', () => {
    test('a configured response wrapper preserves the redirect query', async ({
      page,
    }) => {
      await page.goto(`http://localhost:${port}/?wrap-fetch`);
      await waitForHydration(page);
      await page
        .getByRole('link', { name: 'Redirect with query', exact: true })
        .click();
      await expect(page.getByTestId('route-query')).toHaveText(
        '/exists?callbackUrl=%2Fguarded',
      );
      await expect(page).toHaveURL(
        `http://localhost:${port}/exists?callbackUrl=%2Fguarded`,
      );
    });

    test('a redirect from the initial layout effect preserves the static query', async ({
      page,
    }) => {
      await page.goto(`http://localhost:${port}/?layout-redirect`);
      await expect(page.getByRole('heading')).toHaveText('Existing page');
      await expect
        .poll(() => page.evaluate(() => window.__pushOutcome))
        .toBe('resolved');
      await expect(page.getByTestId('route-query')).toHaveText(
        '/exists?callbackUrl=%2Fguarded',
      );
      await expect(page).toHaveURL(
        `http://localhost:${port}/exists?callbackUrl=%2Fguarded`,
      );
    });

    test('HTTP redirects preserve the static destination query on repeat visits', async ({
      page,
    }) => {
      await page.goto(`http://localhost:${port}/`);
      await waitForHydration(page);
      for (let visit = 0; visit < 2; visit++) {
        await page
          .getByRole('link', { name: 'Redirect with query', exact: true })
          .click();
        await expect(page.getByTestId('route-query')).toHaveText(
          '/exists?callbackUrl=%2Fguarded',
        );
        await expect(page).toHaveURL(
          `http://localhost:${port}/exists?callbackUrl=%2Fguarded`,
        );
        await page.getByRole('link', { name: 'Back', exact: true }).click();
      }
      await page.getByRole('link', { name: 'Plain query link' }).click();
      await expect(page.getByTestId('route-query')).toHaveText('/exists?x=1');
      await expect(page).toHaveURL(`http://localhost:${port}/exists?x=1`);
    });

    test('a thrown redirect on client navigation resolves the push', async ({
      page,
    }) => {
      await page.goto(`http://localhost:${port}/`);
      await waitForHydration(page);
      await page.getByTestId('push-throw-redirect').click();
      await expect(page.getByRole('heading')).toHaveText('Existing page');
      expect(page.url()).toBe(`http://localhost:${port}/exists`);
      // the navigation follows the redirect instead of rejecting
      await expect
        .poll(() => page.evaluate(() => window.__pushOutcome))
        .toBe('resolved');
      // Go back to the index page
      await page.getByRole('link', { name: 'Back' }).click();
      await expect(page.getByRole('heading')).toHaveText('Index');
    });

    test('a push to a path that is not a route path resolves', async ({
      page,
    }) => {
      await page.goto(`http://localhost:${port}/`);
      await waitForHydration(page);
      await page.getByTestId('push-unroutable').click();
      await expect(page.getByRole('heading')).toHaveText('Custom not found');
      expect(page.url()).toBe(`http://localhost:${port}/exists///`);
      await expect
        .poll(() => page.evaluate(() => window.__pushOutcome))
        .toBe('resolved');
    });

    test('a 404 on client navigation resolves the push', async ({ page }) => {
      await page.goto(`http://localhost:${port}/`);
      await waitForHydration(page);
      await page.getByTestId('push-missing').click();
      await expect(page.getByRole('heading')).toHaveText('Custom not found');
      await expect
        .poll(() => page.evaluate(() => window.__pushOutcome))
        .toBe('resolved');
    });
  });
});

test.describe('broken-links: static server', { tag: '@prd' }, () => {
  test.describe('client side navigation', () => {
    let port: number;
    let stopApp: () => Promise<void>;

    test.beforeAll(async () => {
      ({ port, stopApp } = await startApp('STATIC'));
    });

    test.afterAll(async () => {
      await stopApp();
    });

    test('correct link', async ({ page }) => {
      await page.goto(`http://localhost:${port}`);
      await waitForHydration(page);
      // Click on a link to an existing page
      await page.getByRole('link', { name: 'Existing page' }).click();
      // The page renders the target page
      await expect(page.getByRole('heading')).toHaveText('Existing page');
      // The browsers URL is the one of the target page
      expect(page.url()).toBe(`http://localhost:${port}/exists`);
      // Go back to the index page
      await page.getByRole('link', { name: 'Back' }).click();
      await expect(page.getByRole('heading')).toHaveText('Index');
    });

    test('broken link', async ({ page }) => {
      await page.goto(`http://localhost:${port}`);
      await waitForHydration(page);
      // Click on a link to a non-existing page
      await page.getByRole('link', { name: 'Broken link' }).click();
      // The page renders the custom 404.tsx
      await expect(page.getByRole('heading')).toHaveText('Custom not found');
      await expect(page).toHaveTitle('Custom Not Found Title');
      // The browsers URL remains the one that was navigated to
      expect(page.url()).toBe(`http://localhost:${port}/broken`);
      // Go back to the index page
      await page.getByRole('link', { name: 'Back' }).click();
      await expect(page.getByRole('heading')).toHaveText('Index');
    });

    test('a push to a path that is not a route path', async ({ page }) => {
      await page.goto(`http://localhost:${port}`);
      await waitForHydration(page);
      await page.getByTestId('push-unroutable').click();
      await expect(page.getByRole('heading')).toHaveText('Custom not found');
      await expect(page).toHaveTitle('Custom Not Found Title');
      expect(page.url()).toBe(`http://localhost:${port}/exists///`);
      await page.getByRole('link', { name: 'Back' }).click();
      await expect(page.getByRole('heading')).toHaveText('Index');
    });

    test('redirect', async ({ page }) => {
      await page.goto(`http://localhost:${port}`);
      await waitForHydration(page);
      // Click on a link to a redirect
      await page.getByRole('link', { name: 'Correct redirect' }).click();
      // The page renders the target page
      await expect(page.getByRole('heading')).toHaveText('Existing page');
      // The browsers URL is the one of the target page
      expect(page.url()).toBe(`http://localhost:${port}/exists`);
      // Go back to the index page
      await page.getByRole('link', { name: 'Back' }).click();
      await expect(page.getByRole('heading')).toHaveText('Index');
    });

    test('broken redirect', async ({ page }) => {
      await page.goto(`http://localhost:${port}`);
      await waitForHydration(page);
      // Click on a link to a broken redirect
      await page.getByRole('link', { name: 'Broken redirect' }).click();
      // The page renders the custom 404.tsx
      await expect(page.getByRole('heading')).toHaveText('Custom not found');
      await expect(page).toHaveTitle('Custom Not Found Title');
      // The browsers URL remains the link href
      // NOTE: This is inconsistent with server side navigation, but
      //       there is no way to tell where the RSC request was redirected
      //       to before failing with 404.
      expect(page.url()).toBe(`http://localhost:${port}/broken-redirect`);
      // Go back to the index page
      await page.getByRole('link', { name: 'Back' }).click();
      await expect(page.getByRole('heading')).toHaveText('Index');
    });
  });
});

test.describe('broken-links/dynamic-not-found', () => {
  let port: number;
  let stopApp: () => Promise<void>;

  test.beforeAll(async ({ mode }) => {
    ({ port, stopApp } = await startApp(mode));
  });

  test.afterAll(async () => {
    await stopApp();
  });

  test('access sync page directly', async ({ page }) => {
    const response = await page.goto(
      `http://localhost:${port}/dynamic-not-found/sync`,
    );
    expect(response?.status()).toBe(404);
    expect(await response?.text()).toContain('Custom not found');
    await expect(page.getByRole('heading')).toHaveText('Custom not found');
    await expect(page).toHaveTitle('Custom Not Found Title');
  });

  test('access async page directly', async ({ page }) => {
    const response = await page.goto(
      `http://localhost:${port}/dynamic-not-found/async`,
    );
    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading')).toHaveText('Custom not found');
    await expect(page).toHaveTitle('Custom Not Found Title');
  });

  test('access sync page with client navigation', async ({ page }) => {
    await page.goto(`http://localhost:${port}/`);
    await waitForHydration(page);
    await expect(page.getByRole('heading')).toHaveText('Index');
    await page.locator("a[href='/dynamic-not-found/sync']").click();
    await expect(page.getByRole('heading')).toHaveText('Custom not found');
    await expect(page).toHaveTitle('Custom Not Found Title');
  });

  test('access async page with client navigation', async ({ page }) => {
    await page.goto(`http://localhost:${port}/`);
    await waitForHydration(page);
    await expect(page.getByRole('heading')).toHaveText('Index');
    await page.locator("a[href='/dynamic-not-found/async']").click();
    await expect(page.getByRole('heading')).toHaveText('Custom not found');
    await expect(page).toHaveTitle('Custom Not Found Title');
  });
});
