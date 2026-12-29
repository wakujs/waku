import { expect } from '@playwright/test';
import { prepareNormalSetup, test } from './utils.js';

const startApp = prepareNormalSetup('server-enhancer');

test.describe('server-enhancer', () => {
  let port: number;
  let stopApp: () => Promise<void>;

  test.beforeAll(async ({ mode }) => {
    ({ port, stopApp } = await startApp(mode));
  });

  test.afterAll(async () => {
    await stopApp();
  });

  test('wraps the build of a static page, the first directory outermost', async ({
    page,
    mode,
  }) => {
    await page.goto(`http://localhost:${port}/`);
    await expect(page.getByTestId('labels')).toHaveText(
      mode === 'PRD' ? 'outer:build inner:build' : 'outer:guest inner:guest',
    );
  });

  test('wraps each request, up to its streamed content', async ({ request }) => {
    const visitors = ['alice', 'bob'];
    const documents = await Promise.all(
      visitors.map(async (visitor) => {
        const response = await request.get(`http://localhost:${port}/dynamic`, {
          headers: { 'x-visitor': visitor },
        });
        return response.text();
      }),
    );
    visitors.forEach((visitor, index) => {
      const labels = `outer:${visitor} inner:${visitor}`;
      expect(documents[index]).toContain(`<p data-testid="labels">${labels}</p>`);
      expect(documents[index]).toContain(`<p data-testid="streamed-labels">${labels}</p>`);
    });
  });

  test('applies the react-server export of a listed package', async ({ request }) => {
    const response = await request.get(`http://localhost:${port}/dynamic`);
    expect(response.headers()['x-enhancer-package']).toBe('applied');
  });
});
