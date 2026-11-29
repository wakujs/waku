import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Request, expect } from '@playwright/test';
import {
  createFetchResponseReader,
  prepareNormalSetup,
  test,
  waitForHydration,
  waitForSelectorText,
} from './utils.js';

// Instant navigation (`<Link ... unstable_instant>`): on a revisited (cached)
// route, navigation paints the cached shell + the <Suspense> skeleton
// immediately, then streams the fresh dynamic parts in.
const startApp = prepareNormalSetup('instant-nav');

test.describe('instant-nav', () => {
  let port: number;
  let stopApp: () => Promise<void>;

  test.beforeAll(async ({ mode }) => {
    ({ port, stopApp } = await startApp(mode));
  });

  test.afterAll(async () => {
    await stopApp();
  });

  // static layout + dynamic page: the page area is the hole.
  test('revisit paints the cached shell + skeleton, then streams the page', async ({
    page,
  }) => {
    await page.goto(`http://localhost:${port}/post/1`);
    await waitForHydration(page);
    await expect(page.getByTestId('post-body')).toHaveText('Post 1');

    await page.getByTestId('link-post-2').click();
    await expect(page.getByTestId('post-body')).toHaveText('Post 2');

    await page.getByTestId('link-post-1').click();
    await expect(page.getByTestId('page-skeleton')).toBeVisible();
    await expect(page.getByTestId('post-body')).toHaveText('Post 1');
  });

  // An instant navigation to a never-visited route has no cached shell, so it
  // must NOT flash blank/skeleton: it holds the old page until the response.
  test('an uncached instant navigation holds the old page (no blank)', async ({
    page,
  }) => {
    await page.goto(`http://localhost:${port}/post/1`);
    await waitForHydration(page);
    await expect(page.getByTestId('post-body')).toHaveText('Post 1');

    // Delay the RSC so the in-flight window is observable.
    await page.route('**/RSC/**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      await route.continue();
    });

    // /post/3 was never visited -> not cached -> the old page is held.
    await page.getByTestId('link-post-3').click();
    await expect(page.getByTestId('post-body')).toHaveText('Post 1');
    await expect(page.getByTestId('page-skeleton')).toBeHidden();
    await expect(page.getByTestId('post-body')).toHaveText('Post 3');
  });

  // static page + dynamic slice: only the slice is a hole, so the static page
  // content stays put and the skeleton is localized to the slice.
  test('revisit keeps static page content while the dynamic slice streams', async ({
    page,
  }) => {
    await page.goto(`http://localhost:${port}/widget`);
    await waitForHydration(page);
    await expect(page.getByTestId('clock-value')).toBeVisible();

    await page.getByTestId('link-post-1').click();
    await expect(page.getByTestId('post-body')).toHaveText('Post 1');

    await page.getByTestId('link-widget').click();
    await expect(page.getByTestId('widget-static')).toBeVisible();
    await expect(page.getByTestId('clock-skeleton')).toBeVisible();
    await expect(page.getByTestId('clock-value')).toBeVisible();
  });

  // A second instant navigation while the first is still fetching must win
  // (the first is aborted and never reconciles over the second).
  test('a second instant navigation supersedes an in-flight one', async ({
    page,
  }) => {
    await page.goto(`http://localhost:${port}/post/1`);
    await waitForHydration(page);
    await page.getByTestId('link-post-2').click();
    await expect(page.getByTestId('post-body')).toHaveText('Post 2');
    await page.getByTestId('link-post-1').click();
    await expect(page.getByTestId('post-body')).toHaveText('Post 1');

    // /post/1 and /post/2 are cached now; delay the RSC and fire both.
    await page.route('**/RSC/**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      await route.continue();
    });
    await page.getByTestId('link-post-2').click();
    await page.getByTestId('link-post-1').click();
    await expect(page.getByTestId('post-body')).toHaveText('Post 1');
    await expect(page).toHaveURL(/\/post\/1$/);
  });

  // A view prefetch with mode 'once' warms the route's static parts, so even
  // the route's first visit paints the shell instantly.
  test('a prefetched route is instant on its first visit', async ({ page }) => {
    const slowRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('R/slow')) {
        slowRequests.push(request.url());
      }
    });
    await page.goto(`http://localhost:${port}/post/1`);
    await waitForHydration(page);
    // link-slow is in view, so its 'once' prefetch fires on load
    await expect.poll(() => slowRequests.length).toBe(1);
    // let the prefetched response expire (ttl: 300); the statics stay
    await new Promise((resolve) => setTimeout(resolve, 500));

    await page.getByTestId('link-slow').click();
    // the shell paints before the slow response arrives
    await expect(page).toHaveURL(/\/slow$/);
    await expect(page.getByTestId('page-skeleton')).toBeVisible();
    await expect(page.getByTestId('slow-body')).toHaveText('Slow page');
  });

  test('mode once warms a route only once per session', async ({ page }) => {
    const slowRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('R/slow')) {
        slowRequests.push(request.url());
      }
    });
    await page.goto(`http://localhost:${port}/post/1`);
    await waitForHydration(page);
    await expect.poll(() => slowRequests.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 500));

    // the navigation fetches fresh (the prefetched response expired)
    await page.getByTestId('link-slow').click();
    await expect(page.getByTestId('slow-body')).toHaveText('Slow page');
    expect(slowRequests).toHaveLength(2);

    // back on a page with the link in view: 'once' does not warm again
    await page.getByTestId('link-post-1').click();
    await expect(page.getByTestId('post-body')).toHaveText('Post 1');
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(slowRequests).toHaveLength(2);
  });

  // Within the ttl, a navigation reuses the prefetched response and makes no
  // request of its own.
  test('a navigation within the ttl reuses the prefetch', async ({ page }) => {
    const hoverRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('R/hover')) {
        hoverRequests.push(request.url());
      }
    });
    await page.goto(`http://localhost:${port}/post/1`);
    await waitForHydration(page);

    await page.getByTestId('link-hover').hover();
    await expect.poll(() => hoverRequests.length).toBe(1);
    await page.getByTestId('link-hover').click();
    await expect(page.getByTestId('hover-body')).toHaveText('Hover page');
    expect(hoverRequests).toHaveLength(1);
  });

  test('a prefetch after the ttl fetches again', async ({ page }) => {
    const hoverRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('R/hover')) {
        hoverRequests.push(request.url());
      }
    });
    await page.goto(`http://localhost:${port}/post/1`);
    await waitForHydration(page);

    await page.getByTestId('link-hover').hover();
    await expect.poll(() => hoverRequests.length).toBe(1);

    // hovering again within the ttl is deduped
    await page.getByTestId('link-post-1').hover();
    await page.getByTestId('link-hover').hover();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(hoverRequests).toHaveLength(1);

    // after the ttl (600), the same trigger fetches again
    await new Promise((resolve) => setTimeout(resolve, 700));
    await page.getByTestId('link-post-1').hover();
    await page.getByTestId('link-hover').hover();
    await expect.poll(() => hoverRequests.length).toBe(2);
  });

  test('a repeat prefetch omits what the store holds current', async ({
    page,
  }) => {
    const readResponseBody = await createFetchResponseReader(page);
    const bodies: string[] = [];
    page.on('response', (response) => {
      if (response.url().includes('R/hover')) {
        const index = bodies.length;
        bodies.push('pending');
        readResponseBody(response.url()).then(
          (text) => {
            bodies[index] = text;
          },
          () => {},
        );
      }
    });
    await page.goto(`http://localhost:${port}/post/1`);
    await waitForHydration(page);

    await page.getByTestId('link-hover').hover();
    await expect.poll(() => bodies.length).toBe(1);
    await expect.poll(() => bodies[0]).toContain('route:/hover');

    // after the ttl (600), the repeat prefetch sends the stored etags, so
    // the server omits the route template it already proved current
    await new Promise((resolve) => setTimeout(resolve, 700));
    await page.getByTestId('link-post-1').hover();
    await page.getByTestId('link-hover').hover();
    await expect.poll(() => bodies.length).toBe(2);
    await expect.poll(() => bodies[1]).not.toBe('pending');
    expect(bodies[1]).not.toContain('route:/hover');
    expect(bodies[1]).toContain('hover-body');
    expect(bodies[0]).toContain('hover-body');
  });

  test('a redirected instant navigation reconciles to the target', async ({
    page,
  }) => {
    await page.goto(`http://localhost:${port}/gate`);
    await waitForHydration(page);
    await expect(page.getByTestId('gate')).toBeVisible();

    await page.getByTestId('link-post-1').click();
    await expect(page.getByTestId('post-body')).toHaveText('Post 1');

    await page.evaluate(() => {
      const calls: string[] = [];
      const pushState = window.history.pushState.bind(window.history);
      const replaceState = window.history.replaceState.bind(window.history);
      window.history.pushState = (state, unused, url) => {
        calls.push(
          `push ${new URL(String(url), window.location.href).pathname}`,
        );
        pushState(state, unused, url);
      };
      window.history.replaceState = (state, unused, url) => {
        calls.push(
          `replace ${new URL(String(url), window.location.href).pathname}`,
        );
        replaceState(state, unused, url);
      };
      (
        window as typeof window & { __instantNavigationHistory?: string[] }
      ).__instantNavigationHistory = calls;
    });

    // /gate is cached now; revisiting it makes the server redirect to /post/2.
    await page.getByTestId('link-gate').click();
    await expect(page).toHaveURL(/\/post\/2$/);
    await expect(page.getByTestId('post-body')).toHaveText('Post 2');
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(
      await page.evaluate(
        () =>
          (
            window as typeof window & {
              __instantNavigationHistory?: string[];
            }
          ).__instantNavigationHistory,
      ),
    ).toEqual(['push /gate', 'replace /post/2']);
  });

  test('an HTTP redirect during instant navigation retains its query after a server action', async ({
    page,
  }) => {
    await page.goto(`http://localhost:${port}/post/1`);
    await waitForHydration(page);
    await expect(page.getByTestId('post-body')).toHaveText('Post 1');
    await page.getByTestId('link-post-2').click();
    await expect(page.getByTestId('post-body')).toHaveText('Post 2');

    const historyLength = await page.evaluate(() => window.history.length);
    await page.getByTestId('link-login').click();
    await expect(page.getByTestId('route-query')).toHaveText(
      '/login?callbackUrl=%2Fpost%2F1',
    );
    await expect
      .poll(() => page.url())
      .toBe(`http://localhost:${port}/login?callbackUrl=%2Fpost%2F1`);
    expect(await page.evaluate(() => window.history.length)).toBe(
      historyLength + 1,
    );

    await page.locator('button[type="submit"]').click({ noWaitAfter: true });
    await waitForSelectorText(page, '[data-testid="rerender-result"]', 'done');
    await waitForSelectorText(
      page,
      '[data-testid="route-query"]',
      '/login?callbackUrl=%2Fpost%2F1',
    );
    await expect
      .poll(() => page.url())
      .toBe(`http://localhost:${port}/login?callbackUrl=%2Fpost%2F1`);
    await page.evaluate(() => window.history.back());
    await expect.poll(() => page.url()).toBe(`http://localhost:${port}/post/2`);
    await waitForSelectorText(page, '[data-testid="post-body"]', 'Post 2');
  });

  test('middleware refuses a server function call by the route it would render', async ({
    page,
  }) => {
    await page.goto(`http://localhost:${port}/login`);
    await waitForHydration(page);
    const [call] = await Promise.all([
      page.waitForRequest((request) => request.url().includes('/RSC/F/')),
      page.locator('button[type="submit"]').click({ noWaitAfter: true }),
    ]);
    await waitForSelectorText(page, '[data-testid="rerender-result"]', 'done');
    const callFrom = (location: string) =>
      page.request.post(call.url(), {
        data: call.postDataBuffer()!,
        headers: {
          'content-type': call.headers()['content-type']!,
          'x-waku-action-location': location,
        },
      });

    expect((await callFrom('/post/1?redirect=1')).status()).toBe(401);
    const allowed = await callFrom('/post/1');
    expect(allowed.status()).toBe(200);
    expect(await allowed.text()).toContain('"/post/1"');
  });

  // ...and surfaces a fetch error instead of getting stuck on the skeleton.
  test('a failed instant navigation surfaces the error instead of sticking', async ({
    page,
  }) => {
    await page.goto(`http://localhost:${port}/post/1`);
    await waitForHydration(page);
    await expect(page.getByTestId('post-body')).toHaveText('Post 1');

    await page.getByTestId('link-post-2').click();
    await expect(page.getByTestId('post-body')).toHaveText('Post 2');

    // Fail the RSC fetch, then instant-revisit /post/1 (its shell is cached).
    await page.route('**/RSC/**', (route) => route.abort());
    await page.getByTestId('link-post-1').click();
    await expect(page.locator('body')).toContainText(/error/i);
    await expect(page.getByTestId('page-skeleton')).toBeHidden();
    // The optimistic commit already moved to the target URL, the same place a
    // non-instant navigation that errors lands, and the error shows there.
    await expect(page).toHaveURL(/\/post\/1$/);
  });

  // With a dynamic etag (unstable_getEtag), an instant revisit must not let a
  // stale cached etag skip a since-changed slot and show another route's body.
  test('instant revisit does not serve stale content with a dynamic etag', async ({
    page,
  }) => {
    await page.goto(`http://localhost:${port}/post/1`);
    await waitForHydration(page);
    await expect(page.getByTestId('post-body')).toHaveText('Post 1');

    await page.getByTestId('link-post-2').click();
    await expect(page.getByTestId('post-body')).toHaveText('Post 2');

    await page.getByTestId('link-post-1').click();
    await expect(page.getByTestId('post-body')).toHaveText('Post 1');

    await page.getByTestId('link-post-2').click();
    await expect(page.getByTestId('post-body')).toHaveText('Post 2');
  });
});

// The hmr test edits its fixture, so it runs against a worker-local copy. A
// sibling directory keeps the fixture's relative node_modules links valid.
const fixtureSrc = fileURLToPath(
  new URL('./fixtures/instant-nav', import.meta.url),
);
const hmrFixtureDir = join(
  dirname(fixtureSrc),
  `instant-nav-hmr-tmp-${process.pid}`,
);
const distDir = join(fixtureSrc, 'dist');
const startHmrApp = prepareNormalSetup('instant-nav', {
  fixtureDir: hmrFixtureDir,
});

test.describe('instant-nav hmr', { tag: '@dev' }, () => {
  test.use({ actionTimeout: 20_000 });

  let port: number;
  let stopApp: (() => Promise<void>) | undefined;

  test.beforeAll(async () => {
    cpSync(fixtureSrc, hmrFixtureDir, {
      recursive: true,
      filter: (src) => src !== distDir && !src.startsWith(distDir + sep),
    });
    ({ port, stopApp } = await startHmrApp('DEV'));
  });

  test.afterAll(async () => {
    await stopApp?.();
    rmSync(hmrFixtureDir, { recursive: true, force: true });
  });

  test('an HMR update invalidates cached route data', async ({ page }) => {
    const readResponseBody = await createFetchResponseReader(page);
    const layoutFile = join(hmrFixtureDir, 'src/pages/_layout.tsx');
    const original = readFileSync(layoutFile, 'utf-8');
    const bodies: string[] = [];
    page.on('response', (response) => {
      if (response.url().includes('R/slow')) {
        const index = bodies.length;
        bodies.push('pending');
        readResponseBody(response.url()).then(
          (text) => {
            bodies[index] = text;
          },
          () => {},
        );
      }
    });
    await page.goto(`http://localhost:${port}/post/1`);
    await waitForHydration(page);
    // the view prefetch stores /slow's pre-edit template
    await expect.poll(() => bodies.length).toBe(1);

    const widgetResponsePromise = page.waitForResponse((response) =>
      response.url().includes('R/widget'),
    );
    await page.getByTestId('link-widget').hover();
    const widgetResponse = await widgetResponsePromise;
    await readResponseBody(widgetResponse.url());
    await page.getByTestId('link-widget').click();
    await expect(page.getByTestId('widget-static')).toBeVisible();

    const hoverResponsePromise = page.waitForResponse((response) =>
      response.url().includes('R/hover'),
    );
    await page.getByTestId('link-hover').hover();
    const hoverResponse = await hoverResponsePromise;
    await readResponseBody(hoverResponse.url());

    const refetchResponsePromise = page.waitForResponse((response) =>
      response.url().includes('R/widget'),
    );
    await page.getByTestId('minimal-refetch').click();
    await readResponseBody((await refetchResponsePromise).url());

    writeFileSync(
      layoutFile,
      original.replace(
        '<nav data-testid="nav">',
        '<nav data-testid="nav"><span data-testid="hmr-marker">v2</span>',
      ),
    );
    await expect(page.getByTestId('hmr-marker')).toBeVisible();
    await expect(page.getByTestId('widget-static')).toBeVisible();

    await waitForSelectorText(
      page,
      '[data-testid="lazy-clock-value"]',
      'lazy clock loaded',
    );
    await page.evaluate(() => {
      (
        globalThis as typeof globalThis & { __WAKU_TEST_NO_RELOAD__?: boolean }
      ).__WAKU_TEST_NO_RELOAD__ = true;
    });
    const sliceFile = join(hmrFixtureDir, 'src/pages/_slices/lazy-clock.tsx');
    const originalSlice = readFileSync(sliceFile, 'utf-8');

    await page.getByTestId('link-post-1').click();
    await waitForSelectorText(page, '[data-testid="post-body"]', 'Post 1');

    const hmrRequests: string[] = [];
    const recordHmrRequest = (request: Request) => {
      hmrRequests.push(request.url());
    };
    page.on('request', recordHmrRequest);
    const postFile = join(hmrFixtureDir, 'src/pages/post/[id].tsx');
    const originalPost = readFileSync(postFile, 'utf-8');
    const postHmrResponsePromise = page.waitForResponse((response) =>
      response.url().includes('R/post/1'),
    );
    writeFileSync(
      postFile,
      originalPost.replace('await sleep(600)', 'await sleep(601)'),
    );
    await readResponseBody((await postHmrResponsePromise).url());
    page.off('request', recordHmrRequest);
    expect(hmrRequests.some((url) => url.includes('R/widget'))).toBe(false);

    const sliceHmrResponsePromise = page.waitForResponse((response) =>
      response.url().includes('R/post/1'),
    );
    writeFileSync(
      sliceFile,
      originalSlice.replace('lazy clock loaded', 'lazy clock HMR'),
    );
    await readResponseBody((await sliceHmrResponsePromise).url());
    await page.evaluate(() => {
      const link = document.querySelector('[data-testid="link-widget"]');
      if (!(link instanceof HTMLAnchorElement)) {
        throw new Error('Missing widget link');
      }
      link.click();
    });
    await waitForSelectorText(
      page,
      '[data-testid="lazy-clock-value"]',
      'lazy clock HMR',
    );
    expect(
      await page.evaluate(
        () =>
          (
            globalThis as typeof globalThis & {
              __WAKU_TEST_NO_RELOAD__?: boolean;
            }
          ).__WAKU_TEST_NO_RELOAD__,
      ),
    ).toBe(true);

    // the stored template predates the edit, so its etags must not ride
    // the navigation: the response has to carry the fresh route template
    await page.getByTestId('link-slow').click();
    await expect(page.getByTestId('slow-body')).toHaveText('Slow page');
    await expect.poll(() => bodies.length).toBeGreaterThanOrEqual(2);
    await expect.poll(() => bodies[1]).not.toBe('pending');
    expect(bodies[1]).toContain('route:/slow');
    expect(bodies[1]).toContain('hmr-marker');
    await expect(page.getByTestId('hmr-marker')).toBeVisible();

    await page.getByTestId('link-post-1').click();
    await waitForSelectorText(page, '[data-testid="post-body"]', 'Post 1');
    await page.evaluate(() => {
      (
        globalThis as typeof globalThis & {
          __WAKU_TEST_REMOUNT_ROUTER__?: () => void;
        }
      ).__WAKU_TEST_REMOUNT_ROUTER__?.();
    });
    await page.waitForFunction(
      () =>
        (
          globalThis as typeof globalThis & {
            __WAKU_TEST_ROUTER_KEY__?: number;
          }
        ).__WAKU_TEST_ROUTER_KEY__ === 1,
    );
    await expect(page.getByTestId('hmr-marker')).toBeVisible();
    await waitForSelectorText(page, '[data-testid="post-body"]', 'Post 1');

    // an HMR update retires a navigation whose response has not landed yet:
    // the stale response must not commit once it finally arrives
    const post2Requested = Promise.withResolvers<void>();
    const releasePost2 = Promise.withResolvers<void>();
    const post2Delivered = Promise.withResolvers<void>();
    await page.route(
      '**/RSC/R/post/2**',
      async (route) => {
        const response = await route.fetch();
        post2Requested.resolve();
        await releasePost2.promise;
        await route.fulfill({ response });
        post2Delivered.resolve();
      },
      { times: 1 },
    );

    await test.step(
      'request the held navigation',
      async () => {
        await page
          .locator('[data-testid="link-plain-post-2"]')
          .click({ noWaitAfter: true });
        await post2Requested.promise;
      },
      { timeout: 20_000 },
    );

    const delayedPostHmrResponsePromise = page.waitForResponse((response) =>
      response.url().includes('R/post/1'),
    );
    writeFileSync(postFile, originalPost.replace('Post {id}', 'HMR Post {id}'));
    await readResponseBody((await delayedPostHmrResponsePromise).url());

    // the retired response reaches the client, which has to discard it
    await test.step(
      'deliver the retired response',
      async () => {
        releasePost2.resolve();
        await post2Delivered.promise;
      },
      { timeout: 20_000 },
    );

    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );

    await expect.poll(() => page.url()).toBe(`http://localhost:${port}/post/1`);
    await waitForSelectorText(page, '[data-testid="post-body"]', 'HMR Post 1');
  });

  test('HMR replaces an in-flight lazy slice response', async ({ page }) => {
    const readResponseBody = await createFetchResponseReader(page);
    const sliceFile = join(hmrFixtureDir, 'src/pages/_slices/lazy-clock.tsx');
    const source = readFileSync(sliceFile, 'utf-8');
    const firstSliceFetched = Promise.withResolvers<void>();
    const releaseFirstSlice = Promise.withResolvers<void>();
    await page.route(
      '**/RSC/S/lazy-clock**',
      async (route) => {
        const response = await route.fetch();
        firstSliceFetched.resolve();
        await releaseFirstSlice.promise;
        await route.fulfill({ response });
      },
      { times: 1 },
    );

    await page.goto(`http://localhost:${port}/widget`);
    await waitForHydration(page);
    await firstSliceFetched.promise;
    const sliceHmrResponsePromise = page.waitForResponse((response) =>
      response.url().includes('S/lazy-clock'),
    );
    writeFileSync(
      sliceFile,
      source.replace(
        /(<span data-testid="lazy-clock-value">).*?(<\/span>)/,
        '$1lazy clock racing HMR$2',
      ),
    );
    await readResponseBody((await sliceHmrResponsePromise).url());
    releaseFirstSlice.resolve();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );

    await waitForSelectorText(
      page,
      '[data-testid="lazy-clock-value"]',
      'lazy clock racing HMR',
    );
  });
});
