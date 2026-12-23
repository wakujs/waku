import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import { prepareNormalSetup, test, waitForHydration } from './utils.js';

const startApp = prepareNormalSetup('javascript-template', {
  fixtureDir: fileURLToPath(new URL('../templates/02_basic-js', import.meta.url)),
});

test.describe('javascript template', () => {
  let port: number;
  let stopApp: () => Promise<void>;

  test.beforeAll(async ({ mode }) => {
    ({ port, stopApp } = await startApp(mode));
  });

  test.afterAll(async () => {
    await stopApp();
  });

  test('renders the home page, hydrates the counter, and navigates', async ({ page }) => {
    await page.goto(`http://localhost:${port}/`);
    await waitForHydration(page);
    await expect(page).toHaveTitle('Waku');
    await expect(page.getByRole('heading', { level: 1, name: 'Welcome to Waku' })).toBeVisible();

    await page.getByRole('button', { name: 'Count: 0' }).click();
    await expect(page.getByRole('button', { name: 'Count: 1' })).toBeVisible();

    await page.getByRole('link', { name: 'Pages and layouts' }).click();
    await expect(page).toHaveURL(`http://localhost:${port}/topics/pages`);
    await expect(page.getByRole('heading', { level: 1, name: 'Pages and layouts' })).toBeVisible();
  });

  test('renders the 404 page for an unknown topic', async ({ page }) => {
    const response = await page.goto(`http://localhost:${port}/topics/unknown`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  });
});
