import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { prepareStandaloneSetup, test, waitForHydration } from './utils.js';

const startApp = prepareStandaloneSetup('optional-rsdw');

test('renders and hydrates without react-server-dom-webpack', async ({ page }) => {
  const { port, standaloneDir, stopApp } = await startApp('PRD');
  try {
    const lockfile = readFileSync(join(standaloneDir, 'pnpm-lock.yaml'), 'utf8');
    expect(lockfile).not.toContain('react-server-dom-webpack@');

    await page.goto(`http://localhost:${port}/`);
    await waitForHydration(page);
    await expect(page.getByRole('heading')).toHaveText('Home');
  } finally {
    await stopApp();
  }
});
