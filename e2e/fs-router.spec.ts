import { expect } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import {
  prepareNormalSetup,
  test,
  waitForHydration,
  waitForSelectorText,
} from './utils.js';

const startApp = prepareNormalSetup('fs-router');

const checkWithoutJs = async (
  browser: Browser,
  url: string,
  check: (page: Page) => Promise<void>,
): Promise<void> => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto(url);
    await check(page);
  } finally {
    await context.close();
  }
};

test.describe('fs-router', () => {
  let port: number;
  let stopApp: () => Promise<void>;

  test.beforeAll(async ({ mode }) => {
    ({ port, stopApp } = await startApp(mode));
  });

  test.afterAll(async () => {
    await stopApp();
  });

  test('home', async ({ page }) => {
    await page.goto(`http://localhost:${port}`);
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    const backgroundColor = await page.evaluate(() =>
      window
        .getComputedStyle(document.body)
        .getPropertyValue('background-color'),
    );
    expect(backgroundColor).toBe('rgba(0, 0, 0, 0)');
  });

  test('foo', async ({ page }) => {
    await page.goto(`http://localhost:${port}`);
    await waitForHydration(page);
    await page.locator("a[href='/foo']").click({ noWaitAfter: true });
    await waitForSelectorText(page, 'h2', 'Foo');

    await page.goto(`http://localhost:${port}/foo`);
    await expect(page.getByRole('heading', { name: 'Foo' })).toBeVisible();
  });

  test('reloads on build id mismatch', async ({ page }) => {
    let navigations = 0;
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) {
        navigations++;
      }
    });
    await page.goto(`http://localhost:${port}`);
    await waitForHydration(page);

    const html = await page.content();
    const buildId = html.match(/\\"_buildId\\":\\"([^\\]+)\\"/)?.[1] ?? '';
    expect(buildId.length).toBeGreaterThan(0);

    await page.route('**/RSC/**', async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      await route.fulfill({
        status: response.status(),
        headers: response.headers(),
        body: body.replaceAll(buildId, 'tampered'),
      });
    });

    await page.locator("a[href='/foo']").click();
    await expect
      .poll(() => navigations, { timeout: 10_000 })
      .toBeGreaterThanOrEqual(2);
    await expect.poll(() => page.url()).toBe(`http://localhost:${port}/foo`);
  });

  test('reloads once when a lazy slice stays on another build', async ({
    page,
  }) => {
    await page.goto(`http://localhost:${port}`);
    await waitForHydration(page);
    const html = await page.content();
    const buildId = html.match(/\\"_buildId\\":\\"([^\\]+)\\"/)?.[1] ?? '';
    expect(buildId.length).toBeGreaterThan(0);

    let navigations = 0;
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) {
        navigations++;
      }
    });
    const navigationsAtSliceFailure: number[] = [];
    page.on('console', (msg) => {
      if (msg.text().includes('Failed to fetch slice')) {
        navigationsAtSliceFailure.push(navigations);
      }
    });
    await page.route('**/RSC/S/**', async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      await route.fulfill({
        status: response.status(),
        headers: response.headers(),
        body: body.replaceAll(buildId, 'tampered'),
      });
    });

    await page.goto(`http://localhost:${port}/page-with-slices`);
    await expect
      .poll(() => navigationsAtSliceFailure.includes(2), { timeout: 10_000 })
      .toBe(true);
    // eslint-disable-next-line playwright/no-wait-for-timeout
    await page.waitForTimeout(2000);
    expect(navigations).toBe(2);
  });

  test('recovers when the entry chunk itself fails to load', async ({
    page,
    mode,
  }) => {
    // https://github.com/wakujs/waku/issues/2238
    // Dev bootstrap is a virtual module, not a hashed asset.
    // eslint-disable-next-line playwright/no-skipped-test
    test.skip(mode === 'DEV', 'covers the production bootstrap import only');
    const staleEntry = '/assets/index-stale-build.js';
    let navigations = 0;
    let staleEntryRequests = 0;
    let currentEntryRequests = 0;
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) {
        navigations++;
      }
    });
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (pathname === staleEntry) {
        staleEntryRequests++;
      } else if (/^\/assets\/index-[\w-]+\.js$/.test(pathname)) {
        currentEntryRequests++;
      }
    });
    // Model a deploy-window skew. The first document is the old build, so it
    // points at an entry chunk that the server does not have. The reload gets
    // the current document, pointing at the chunk that really is deployed. The
    // entry hash appears in a modulepreload link as well as in the bootstrap
    // import, so rewrite every occurrence.
    let firstDocument = true;
    await page.route(`http://localhost:${port}/`, async (route) => {
      if (!firstDocument) {
        await route.continue();
        return;
      }
      firstDocument = false;
      const response = await route.fetch();
      const html = await response.text();
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'cache-control': 'no-store' },
        body: html.replaceAll(/\/assets\/index-[\w-]+\.js/g, staleEntry),
      });
    });
    await page.route(`**${staleEntry}`, (route) =>
      route.fulfill({
        status: 404,
        headers: { 'cache-control': 'no-store' },
        body: '',
      }),
    );
    await page.goto(`http://localhost:${port}`);
    await expect
      .poll(() => navigations, { timeout: 10_000 })
      .toBeGreaterThanOrEqual(2);
    await waitForHydration(page);
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    expect(staleEntryRequests).toBeGreaterThanOrEqual(1);
    expect(currentEntryRequests).toBeGreaterThanOrEqual(1);
  });

  test('stops reloading when the entry chunk stays broken', async ({
    page,
    mode,
  }) => {
    // https://github.com/wakujs/waku/issues/2238
    // eslint-disable-next-line playwright/no-skipped-test
    test.skip(mode === 'DEV', 'covers the production bootstrap import only');
    const staleEntry = '/assets/index-stale-build.js';
    let navigations = 0;
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) {
        navigations++;
      }
    });
    // Unlike the test above, every document points at the missing chunk, so
    // recovery can never succeed. Without the retry marker this reloads
    // forever, so what matters is that the count settles rather than its
    // exact value.
    await page.route(`http://localhost:${port}/`, async (route) => {
      const response = await route.fetch();
      const html = await response.text();
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'cache-control': 'no-store' },
        body: html.replaceAll(/\/assets\/index-[\w-]+\.js/g, staleEntry),
      });
    });
    await page.route(`**${staleEntry}`, (route) =>
      route.fulfill({
        status: 404,
        headers: { 'cache-control': 'no-store' },
        body: '',
      }),
    );
    await page.goto(`http://localhost:${port}`);
    // eslint-disable-next-line playwright/no-wait-for-timeout
    await page.waitForTimeout(2000);
    const settled = navigations;
    // eslint-disable-next-line playwright/no-wait-for-timeout
    await page.waitForTimeout(2000);
    expect(navigations).toBe(settled);
    expect(settled).toBeGreaterThanOrEqual(2);
    expect(settled).toBeLessThan(5);
  });

  test('leaving while a chunk loads does not reload the page', async ({
    page,
    mode,
  }) => {
    // eslint-disable-next-line playwright/no-skipped-test
    test.skip(mode === 'DEV', 'covers the production recovery only');
    // Leaving from a hydrated page makes Firefox hit the bug every time.
    await page.goto(`http://localhost:${port}/subroute`);
    await waitForHydration(page);
    let navigations = 0;
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) {
        navigations++;
      }
    });
    const layoutChunk = /\/assets\/_layout-[\w-]+\.js$/;
    const held = Promise.withResolvers<void>();
    await page.route(layoutChunk, async (route) => {
      await held.promise;
      await route.continue().catch(() => {});
    });
    const layoutRequest = page.waitForRequest(layoutChunk);
    await page.goto(`http://localhost:${port}/subroute/test`);
    await layoutRequest;
    // The next page preloads the held chunk too, which can delay its load.
    await page.goto(`http://localhost:${port}/subroute/test/deep/path`, {
      waitUntil: 'commit',
    });
    held.resolve();
    await expect(
      page.getByRole('heading', {
        name: 'Subroute Catch-All: test/deep/path',
      }),
    ).toBeVisible();
    expect(navigations).toBe(2);
  });

  test('foo with trailing slash', async ({ page }) => {
    await page.goto(`http://localhost:${port}/foo/`);
    await expect(page.getByRole('heading', { name: 'Foo' })).toBeVisible();
  });

  test('nested/foo', async ({ page }) => {
    // /nested/foo is defined as a staticPath of /nested/[id] which matches this layout
    await page.goto(`http://localhost:${port}/nested/foo`);
    await expect(
      page.getByRole('heading', { name: 'Nested / foo' }),
    ).toBeVisible();
  });

  test('nested/baz', async ({ page }) => {
    await page.goto(`http://localhost:${port}/nested/baz`);
    await expect(
      page.getByRole('heading', { name: 'Nested Layout' }),
    ).toBeVisible();
  });

  test('nested/baz with trailing slash', async ({ page }) => {
    await page.goto(`http://localhost:${port}/nested/baz/`);
    await expect(
      page.getByRole('heading', { name: 'Nested Layout' }),
    ).toBeVisible();
  });

  test('exactPath', async ({ page }) => {
    await page.goto(`http://localhost:${port}/exact/[slug]`);
    await expect(
      page.getByRole('heading', { name: 'Exact path' }),
    ).toBeVisible();
    const res = await fetch(`http://localhost:${port}/exact/foo`);
    expect(res.status).toBe(404);
  });

  test('dynamic layout with params', async ({ page }) => {
    await page.goto(`http://localhost:${port}/dynamic-layout/abc/def`);
    await expect(
      page.getByRole('heading', { name: 'abc / def' }),
    ).toBeVisible();
    await expect(page.getByTestId('dynamic-layout-id')).toHaveText('abc');
    await page.goto(`http://localhost:${port}/dynamic-layout/xyz/def`);
    await expect(
      page.getByRole('heading', { name: 'xyz / def' }),
    ).toBeVisible();
    await expect(page.getByTestId('dynamic-layout-id')).toHaveText('xyz');
  });

  test('static layout with staticPaths above a dynamic page', async ({
    page,
  }) => {
    await page.goto(`http://localhost:${port}/i18n/ja/post/hello`);
    await expect(
      page.getByRole('heading', { name: 'ja / hello' }),
    ).toBeVisible();
    await expect(page.getByTestId('i18n-lang')).toHaveText('ja');
    const renderedAt = await page.getByTestId('i18n-rendered-at').textContent();
    await page.goto(`http://localhost:${port}/i18n/ja/post/world`);
    await expect(
      page.getByRole('heading', { name: 'ja / world' }),
    ).toBeVisible();
    await expect(page.getByTestId('i18n-rendered-at')).toHaveText(renderedAt!);
    await page.goto(`http://localhost:${port}/i18n/en/post/hello`);
    await expect(page.getByTestId('i18n-lang')).toHaveText('en');
    const res = await fetch(`http://localhost:${port}/i18n/fr/post/hello`);
    expect(res.status).toBe(404);
  });

  test('static layout without staticPaths is shared by dynamic pages', async ({
    page,
  }) => {
    await page.goto(`http://localhost:${port}/shared-layout/en/post/hello`);
    await expect(
      page.getByRole('heading', { name: 'en / hello' }),
    ).toBeVisible();
    await expect(page.getByTestId('shared-layout-lang')).toHaveText('any');
    const renderedAt = await page
      .getByTestId('shared-layout-rendered-at')
      .textContent();
    await page.goto(`http://localhost:${port}/shared-layout/fr/post/world`);
    await expect(
      page.getByRole('heading', { name: 'fr / world' }),
    ).toBeVisible();
    await expect(page.getByTestId('shared-layout-rendered-at')).toHaveText(
      renderedAt!,
    );
  });

  test(
    'static layout with staticPaths renders at build time',
    { tag: '@prd' },
    async ({ page }) => {
      const curr = Date.now();
      await page.goto(`http://localhost:${port}/i18n/en/post/hello`);
      const rendered = Number(
        (await page.getByTestId('i18n-rendered-at').textContent()) ?? '',
      );
      expect(rendered).toBeLessThan(curr);
    },
  );

  test('search params (fs-router getConfig codec, typegen)', async ({
    page,
  }) => {
    await page.goto(`http://localhost:${port}/search?q=hi&page=2`);
    await waitForHydration(page);
    // props.search parsed on the server by the route's getConfig codec
    await expect(page.getByTestId('server-search')).toHaveText(
      '{"q":"hi","page":2}',
    );
    await expect(page.getByTestId('client-search')).toHaveText(
      '{"q":"hi","page":2}',
    );
    // setSearch serializes with the codec and navigates
    await page.getByTestId('next-page').click();
    await expect(page).toHaveURL(/[?&]page=3(&|$)/);
    await expect(page.getByTestId('client-search')).toHaveText(
      '{"q":"hi","page":3}',
    );
    await expect(page.getByTestId('server-search')).toHaveText(
      '{"q":"hi","page":3}',
    );
  });

  test('search params (local codec on a grouped route)', async ({ page }) => {
    await page.goto(`http://localhost:${port}/grouped-search?q=hi&page=2`);
    await waitForHydration(page);
    await expect(page.getByTestId('grouped-server-search')).toHaveText(
      '{"q":"hi","page":2}',
    );
    await expect(page.getByTestId('grouped-client-search')).toHaveText(
      '{"q":"hi","page":2}',
    );
  });

  test('search params (Zod-backed codec via typegen)', async ({ page }) => {
    // the codec is attached via getConfig and typed via generated pages.gen.ts;
    // no hand-written `declare module` augmentation is needed
    await page.goto(`http://localhost:${port}/zod-search?q=hi&page=2`);
    await waitForHydration(page);
    await expect(page.getByTestId('zod-server-search')).toHaveText(
      '{"q":"hi","page":2}',
    );
    await expect(page.getByTestId('zod-client-search')).toHaveText(
      '{"q":"hi","page":2}',
    );
  });

  test('search params (Zod codec rejects an invalid query with 400)', async () => {
    const res = await fetch(`http://localhost:${port}/zod-search?page=0`);
    expect(res.status).toBe(400);
  });

  test('search params (nuqs-backed codec via typegen)', async ({ page }) => {
    await page.goto(`http://localhost:${port}/nuqs-search?q=hi&page=2`);
    await waitForHydration(page);
    await expect(page.getByTestId('nuqs-server-search')).toHaveText(
      '{"q":"hi","page":2}',
    );
    await expect(page.getByTestId('nuqs-client-search')).toHaveText(
      '{"q":"hi","page":2}',
    );
  });

  test('search params (nuqs codec rejects an invalid query with 400)', async () => {
    // the codec loads with { strict: true }, so a bad value throws -> 400
    const res = await fetch(`http://localhost:${port}/nuqs-search?page=abc`);
    expect(res.status).toBe(400);
  });

  test('static-nested encoded path with trailing slash', async ({ page }) => {
    await page.goto(`http://localhost:${port}/static-nested/encoded%20path/`);
    await expect(
      page.getByRole('heading', { name: 'Nested / encoded path' }),
    ).toBeVisible();
  });

  test('check hydration error', async ({ page }) => {
    const messages: string[] = [];
    page.on('console', (msg) => messages.push(msg.text()));
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`http://localhost:${port}/`);
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    expect(messages.join('\n')).not.toContain('hydration-mismatch');
    expect(errors.join('\n')).not.toContain('Minified React error #418');
  });

  test('check hydration error with useId', async ({ page }) => {
    const messages: string[] = [];
    page.on('console', (msg) => messages.push(msg.text()));
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`http://localhost:${port}/foo`);
    await expect(page.getByRole('heading', { name: 'Foo' })).toBeVisible();
    await waitForHydration(page);
    expect(messages.join('\n')).not.toContain('hydration-mismatch');
    expect(errors.join('\n')).not.toContain('Minified React error #418');
  });

  test('api hi', async () => {
    const res = await fetch(`http://localhost:${port}/hi`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('Hello from API!');
  });

  test('api hi with trailing slash', async () => {
    const res = await fetch(`http://localhost:${port}/hi/`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('Hello from API!');
  });

  test('api hi.txt', async () => {
    const res = await fetch(`http://localhost:${port}/hi.txt`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('hello from a text file!');
  });

  test('api empty', async () => {
    const res = await fetch(`http://localhost:${port}/empty`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
  });

  test('api hi with POST', async () => {
    const res = await fetch(`http://localhost:${port}/hi`, {
      method: 'POST',
      body: 'from the test!',
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('POST Hello from API! from the test!');
  });

  test('api hi with POST and trailing slash', async () => {
    const res = await fetch(`http://localhost:${port}/hi/`, {
      method: 'POST',
      body: 'from the test!',
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('POST Hello from API! from the test!');
  });

  test('api has-default GET', async () => {
    const res = await fetch(`http://localhost:${port}/has-default`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('GET');
  });

  test('api has-default POST', async () => {
    const res = await fetch(`http://localhost:${port}/has-default`, {
      method: 'POST',
      body: 'from the test!',
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('default: POST');
  });

  test('api blog/rss.xml', async () => {
    const res = await fetch(`http://localhost:${port}/blog/rss.xml`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/xml');
    const text = await res.text();
    expect(text).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(text).toContain('<rss version="2.0">');
  });

  test('_components', async ({ page }) => {
    await page.goto(`http://localhost:${port}/_components/Counter`);
    await expect(page.getByText('404 Not Found')).toBeVisible();
  });

  test('_actions', async ({ page }) => {
    await page.goto(`http://localhost:${port}/_actions/hello-world`);
    await expect(page.getByText('404 Not Found')).toBeVisible();
  });

  test('alt click', async ({ page }) => {
    await page.goto(`http://localhost:${port}`);
    await waitForHydration(page);
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    await page.locator("a[href='/foo']").click({
      button: 'right',
    });
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    await page.locator("a[href='/foo']").click({
      modifiers: ['ControlOrMeta'],
    });
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  });

  test('encoded path - space - dynamic', async ({ page }) => {
    await page.goto(`http://localhost:${port}`);
    await waitForHydration(page);
    await page.locator("a[href='/nested/encoded%20path']").click();
    await expect(
      page.getByRole('heading', { name: 'Nested / encoded path' }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Nested / encoded path' }),
    ).toBeVisible();
  });

  test('encoded path - space - static', async ({ page }) => {
    await page.goto(`http://localhost:${port}`);
    await waitForHydration(page);
    await page.locator("a[href='/static-nested/encoded%20path']").click();
    await expect(
      page.getByRole('heading', { name: 'Nested / encoded path' }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Nested / encoded path' }),
    ).toBeVisible();
  });

  test('encoded path - unicode - dynamic', async ({ page }) => {
    await page.goto(`http://localhost:${port}`);
    await waitForHydration(page);
    await page
      .locator("a[href='/nested/encoded%E6%B8%AC%E8%A9%A6path']")
      .click();
    await expect(
      page.getByRole('heading', {
        name: 'Nested / encoded測試path',
      }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole('heading', {
        name: 'Nested / encoded測試path',
      }),
    ).toBeVisible();
  });

  test('encoded path - unicode - static', async ({ page }) => {
    await page.goto(`http://localhost:${port}`);
    await waitForHydration(page);
    await page
      .locator("a[href='/static-nested/encoded%E6%B8%AC%E8%A9%A6path']")
      .click();
    await expect(
      page.getByRole('heading', {
        name: 'Nested / encoded測試path',
      }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole('heading', {
        name: 'Nested / encoded測試path',
      }),
    ).toBeVisible();
  });

  test('check hydration error with unicode page', async ({ page }) => {
    const messages: string[] = [];
    page.on('console', (msg) => messages.push(msg.text()));
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`http://localhost:${port}/%E4%B8%AD%E6%96%87`);
    await waitForHydration(page);
    await expect(
      page.getByRole('heading', { name: '/%E4%B8%AD%E6%96%87' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: '/中文' })).toBeHidden();
    expect(messages.join('\n')).not.toContain('hydration-mismatch');
    expect(errors.join('\n')).not.toContain('Minified React error #418');
  });

  test('slices', async ({ page }) => {
    await page.goto(`http://localhost:${port}/page-with-slices`);
    await waitForHydration(page);
    const sliceText = await page.getByTestId('slice001').textContent();
    expect(sliceText?.startsWith('Slice 001')).toBeTruthy();
    await expect(page.getByTestId('slice002')).toHaveText(
      'Slice 002: Hello from page with slices',
    );
  });

  test('slug slices', async ({ page }) => {
    await page.goto(`http://localhost:${port}/page-with-slices`);
    await waitForHydration(page);
    await expect(page.getByTestId('dynamic-slice')).toHaveText(
      'Dynamic Slice: test123',
    );
  });

  test(
    'static slug slice is served from build-time cache',
    { tag: '@prd' },
    async ({ page }) => {
      // `_slices/cache-time/[id].tsx` is a static slug slice with
      // `staticPaths: ['foo']`. With build-time pre-rendering its
      // `Date.now()` is baked at build (before this test started), so
      // it must be older than `curr`. Without it, the slice would
      // render on the first PRD request — after `curr`. The route is
      // dedicated so this test is the first request to that slice.
      const curr = Date.now();
      await page.goto(`http://localhost:${port}/cache-time`);
      await waitForHydration(page);
      const text = (await page
        .getByTestId('cache-time-foo')
        .textContent()) as string;
      const time = Number(text.split(':')[1]);
      expect(time).toBeLessThan(curr);
    },
  );

  test('static slug slice renders on the page', async ({ page }) => {
    await page.goto(`http://localhost:${port}/page-with-slices`);
    await waitForHydration(page);
    await expect(page.getByTestId('preset-slice')).toHaveText(
      'Preset Slice: foo',
    );
  });

  test(
    'static layout inside a dynamic-path route is served from build-time cache',
    { tag: '@prd' },
    async ({ page }) => {
      // `/cache-check/[name]` is a dynamic-path route whose layout is
      // static and renders `Date.now()`. With build-time caching the
      // value was baked at build (before this test even started), so
      // it must be older than `curr`. Without it, the layout would
      // render at runtime on this first request, after `curr`.
      const curr = Date.now();
      await page.goto(`http://localhost:${port}/cache-check/foo`);
      const rendered = Number(
        (await page.getByTestId('cache-check-time').textContent()) ?? '',
      );
      expect(rendered).toBeLessThan(curr);
    },
  );

  test('segment route in group route', async ({ page }) => {
    await page.goto(
      `http://localhost:${port}/page-with-segment/introducing-waku`,
    );
    const heading = page.getByRole('heading', { name: 'introducing-waku' });
    await expect(heading).toBeVisible();
  });

  test('segment route', async ({ page }) => {
    await page.goto(
      `http://localhost:${port}/page-with-segment/article/introducing-waku`,
    );
    const heading = page.getByRole('heading', { name: 'introducing-waku' });
    await expect(heading).toBeVisible();
  });

  test('css split', async ({ page }) => {
    // each ssr-ed page includes split css
    await page.goto(`http://localhost:${port}/css-split/page1`);
    await waitForHydration(page);
    await expect(page.getByText('css-split / page1 / index')).toHaveCSS(
      'color',
      'rgb(255, 0, 0)', // red
    );
    await page.goto(`http://localhost:${port}/css-split/page1/nested`);
    await waitForHydration(page);
    await expect(
      page.getByText('css-split / page1 / nested / index'),
    ).toHaveCSS(
      'color',
      'rgb(255, 0, 0)', // red
    );
    await page.goto(`http://localhost:${port}/css-split/page2`);
    await waitForHydration(page);
    await expect(page.getByText('css-split / page2 / index')).toHaveCSS(
      'color',
      'rgb(0, 0, 255)', // blue
    );
    await page.goto(`http://localhost:${port}/css-split/page2/nested`);
    await waitForHydration(page);
    await expect(
      page.getByText('css-split / page2 / nested / index'),
    ).toHaveCSS(
      'color',
      'rgb(0, 0, 255)', // blue
    );

    // client navigation cannot remove existing styles
    // page1 -> red
    // page2 -> blue
    // page1 -> blue (last stylesheet wins)
    await page.goto(`http://localhost:${port}/css-split/page1`);
    await waitForHydration(page);
    await expect(page.getByText('css-split / page1 / index')).toHaveCSS(
      'color',
      'rgb(255, 0, 0)', // red
    );
    await page.locator("a[href='/css-split/page2']").click();
    await expect(page.getByText('css-split / page2 / index')).toHaveCSS(
      'color',
      'rgb(0, 0, 255)', // blue
    );
    await page.locator("a[href='/css-split/page1']").click();
    await expect(page.getByText('css-split / page1 / index')).toHaveCSS(
      'color',
      'rgb(0, 0, 255)', // blue
    );
  });

  test('prefixed dynamic segment @[username]', async ({ page }) => {
    await page.goto(`http://localhost:${port}/@alice`);
    await expect(
      page.getByRole('heading', { name: 'Profile / alice' }),
    ).toBeVisible();
  });

  test('prefixed dynamic segment @[username] with different value', async ({
    page,
  }) => {
    await page.goto(`http://localhost:${port}/@bob`);
    await expect(
      page.getByRole('heading', { name: 'Profile / bob' }),
    ).toBeVisible();
  });

  test('static @foo takes priority over dynamic @[username]', async ({
    page,
  }) => {
    await page.goto(`http://localhost:${port}/@foo`);
    await expect(
      page.getByRole('heading', { name: 'Static Foo' }),
    ).toBeVisible();
  });

  test('subroute', async ({ page }) => {
    await page.goto(`http://localhost:${port}/subroute`);
    await expect(page.getByRole('heading', { name: 'Subroute' })).toBeVisible();
  });

  test('subroute catch-all', async ({ page }) => {
    await page.goto(`http://localhost:${port}/subroute/test`);
    await expect(
      page.getByRole('heading', { name: 'Subroute Catch-All: test' }),
    ).toBeVisible();
    // Leaving before hydration aborts chunk loads, which this test is not about.
    await waitForHydration(page);

    await page.goto(`http://localhost:${port}/subroute/test/deep/path`);
    await expect(
      page.getByRole('heading', {
        name: 'Subroute Catch-All: test/deep/path',
      }),
    ).toBeVisible();
  });

  test('metadata: page overrides layout without JS', async ({ browser }) => {
    // Crawlers and social scrapers read this path, not the hydrated one.
    await checkWithoutJs(
      browser,
      `http://localhost:${port}/metadata`,
      async (page) => {
        await expect(page.locator('title')).toHaveCount(1);
        await expect(page).toHaveTitle('Metadata Page');
        const description = page.locator('meta[name="description"]');
        await expect(description).toHaveCount(1);
        await expect(description).toHaveAttribute(
          'content',
          'page description',
        );
        const ogTitle = page.locator('meta[property="og:title"]');
        await expect(ogTitle).toHaveCount(1);
        await expect(ogTitle).toHaveAttribute('content', 'page og title');
        // only the layout declares this one, so it survives untouched
        const ogSiteName = page.locator('meta[property="og:site_name"]');
        await expect(ogSiteName).toHaveCount(1);
        await expect(ogSiteName).toHaveAttribute(
          'content',
          'layout og site name',
        );
      },
    );
  });

  test('metadata: layout applies when the page declares none', async ({
    browser,
  }) => {
    await checkWithoutJs(
      browser,
      `http://localhost:${port}/metadata/inherited`,
      async (page) => {
        await expect(page.locator('title')).toHaveCount(1);
        await expect(page).toHaveTitle('Metadata Layout');
      },
    );
  });

  test('metadata: the merged title survives hydration', async ({ page }) => {
    // Where React puts the tags it re-adds differs between dev and build, so
    // only the resolved title is a guarantee.
    await page.goto(`http://localhost:${port}/metadata`);
    await waitForHydration(page);
    await expect(page).toHaveTitle('Metadata Page');
  });

  test('metadata: viewport is not deduplicated', async ({ browser }) => {
    // Deliberate: a key resolved by its last occurrence cannot be merged.
    await checkWithoutJs(
      browser,
      `http://localhost:${port}/metadata/viewport`,
      async (page) => {
        const viewport = page.locator('meta[name="viewport"]');
        await expect(viewport).toHaveCount(2);
        await expect(viewport.nth(0)).toHaveAttribute(
          'content',
          'width=device-width, initial-scale=1',
        );
        await expect(viewport.nth(1)).toHaveAttribute('content', 'width=400');
      },
    );
  });

  test('hydrates a page with an element named like the payload global', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`http://localhost:${port}/named-element`);
    await waitForHydration(page);
    expect(errors).toEqual([]);
  });

  test('navigates from a page without SSR that has an element named like the prefetch global', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`http://localhost:${port}/named-element-no-ssr`);
    await expect(
      page.getByRole('heading', { name: 'Named element without SSR' }),
    ).toBeVisible();
    await page.locator("a[href='/foo']").click();
    await expect(page).toHaveURL(`http://localhost:${port}/foo`);
    await expect(page.getByRole('heading', { name: 'Foo' })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('no ssr from getConfig', async ({ page, request }) => {
    const response = await request.get(`http://localhost:${port}/no-ssr`);
    expect(await response.text()).not.toContain('No SSR from getConfig');

    await page.goto(`http://localhost:${port}/no-ssr`);
    await expect(
      page.getByRole('heading', { name: 'No SSR from getConfig', exact: true }),
    ).toBeVisible();
  });
});
