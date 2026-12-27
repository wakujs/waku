import { cpSync, existsSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page, Request } from '@playwright/test';
import { expect } from '@playwright/test';
import { prepareNormalSetup, test, waitForHydration } from './utils.js';

const startApp = prepareNormalSetup('hot-reload');

const minimalFixtureSrc = fileURLToPath(new URL('./fixtures/minimal-examples', import.meta.url));
const minimalHmrFixtureDir = join(
  dirname(minimalFixtureSrc),
  `minimal-examples-hmr-tmp-${process.pid}`,
);
const minimalDistDir = join(minimalFixtureSrc, 'dist');
const startMinimalHmrApp = prepareNormalSetup('minimal-examples', {
  fixtureDir: minimalHmrFixtureDir,
});

const originalFiles: { [key: string]: string | false } = {};

function modifyFile(standaloneDir: string, file: string, search: string, replace: string) {
  const filePath = join(standaloneDir, file);
  const content = readFileSync(filePath, 'utf-8');
  originalFiles[filePath] ??= content;
  writeFileSync(filePath, content.replace(search, replace));
}

function createFile(standaloneDir: string, file: string, content: string) {
  const filePath = join(standaloneDir, file);
  if (existsSync(filePath)) {
    originalFiles[filePath] ??= readFileSync(filePath, 'utf-8');
  } else {
    originalFiles[filePath] ??= false;
  }
  writeFileSync(filePath, content);
}

async function expectBackgroundColor(page: Page, selector: string, backgroundColor: string) {
  await expect
    .poll(
      () =>
        page.evaluate(
          ({ selector }) =>
            document.querySelector(selector)
              ? window
                  .getComputedStyle(document.querySelector(selector)!)
                  .getPropertyValue('background-color')
              : null,
          { selector },
        ),
      { timeout: 10_000 },
    )
    .toBe(backgroundColor);
}

async function expectNoFullReloadFor(page: Page) {
  // Give Vite time to surface a delayed full reload after the hot update.
  let mainDocumentRequested = false;
  const onRequest = (request: Request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      mainDocumentRequested = true;
    }
  };

  page.on('request', onRequest);
  try {
    // eslint-disable-next-line playwright/no-wait-for-timeout
    await page.waitForTimeout(500);
  } finally {
    page.off('request', onRequest);
  }

  expect(mainDocumentRequested).toBe(false);
}

test.afterAll(() => {
  for (const [file, content] of Object.entries(originalFiles)) {
    if (content === false) {
      unlinkSync(file);
    } else {
      writeFileSync(file, content);
    }
  }
});

test.describe('hot reload', () => {
  let port: number;
  let stopApp: () => Promise<void>;
  let standaloneDir: string;
  let serverOutput = '';

  test.beforeAll(async () => {
    ({
      port,
      stopApp,
      fixtureDir: standaloneDir,
    } = await startApp('DEV', {
      onServerOutput: (data) => {
        serverOutput += data;
      },
    }));
  });

  test.afterAll(async () => {
    await stopApp();
  });

  test('server and client', async ({ page }) => {
    await page.goto(`http://localhost:${port}/`);
    await waitForHydration(page);
    await expect(page.getByText('Home Page')).toBeVisible();
    await expect(page.getByTestId('count')).toHaveText('0');
    await page.getByTestId('increment').click();
    await expect(page.getByTestId('count')).toHaveText('1');
    // Server component hot reload
    modifyFile(standaloneDir, 'src/pages/index.tsx', 'Home Page', 'Modified Page');
    await expectNoFullReloadFor(page);
    await expect(page.getByText('Modified Page')).toBeVisible();
    await expect(page.getByTestId('count')).toHaveText('1');
    await page.getByTestId('increment').click();
    await expect(page.getByTestId('count')).toHaveText('2');
    // Client component HMR
    modifyFile(standaloneDir, 'src/components/counter.tsx', 'Increment', 'Plus One');
    await expectNoFullReloadFor(page);
    await expect(page.getByTestId('increment')).toHaveText('Plus One');
    await expect(page.getByTestId('count')).toHaveText('2');
    await page.getByTestId('increment').click();
    await expect(page.getByTestId('count')).toHaveText('3');
    // Server component hot reload again
    modifyFile(standaloneDir, 'src/pages/index.tsx', 'Modified Page', 'Edited Page');
    await expectNoFullReloadFor(page);
    await expect(page.getByText('Edited Page')).toBeVisible();
    await expect(page.getByTestId('count')).toHaveText('3');
    await page.getByTestId('increment').click();
    await expect(page.getByTestId('count')).toHaveText('4');
    // Jump to another page and back
    await page.getByTestId('about').click();
    await expect(page.getByText('About Page')).toBeVisible();
    modifyFile(standaloneDir, 'src/pages/about.tsx', 'About Page', 'About2 Page');
    await expectNoFullReloadFor(page);
    await expect(page.getByText('About2 Page')).toBeVisible();
    await page.getByTestId('home').click();
    await expect(page.getByText('Edited Page')).toBeVisible();
    // Modify with a JSX syntax error
    modifyFile(standaloneDir, 'src/pages/index.tsx', '<p>Edited Page</p>', '<pEdited Page</p>');
    await expectNoFullReloadFor(page);
    await expect(page.locator('vite-error-overlay')).toBeAttached();
    modifyFile(standaloneDir, 'src/pages/index.tsx', '<pEdited Page</p>', '<p>Fixed Page</p>');
    await expectNoFullReloadFor(page);
    await expect(page.locator('vite-error-overlay')).toHaveCount(0);
    await expect(page.getByText('Fixed Page')).toBeVisible();
  });

  test('router owns the replaceable HMR target', async ({ page }) => {
    await page.goto(`http://localhost:${port}/`);
    await waitForHydration(page);

    const requests = await page.evaluate(() => {
      const urls: string[] = [];
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (...args) => {
        urls.push(String(args[0]));
        return originalFetch(...args);
      };
      try {
        globalThis.__WAKU_REFETCH_RSC__?.();
      } finally {
        globalThis.fetch = originalFetch;
      }
      return urls;
    });

    expect(requests).toEqual([]);
  });

  test('RSC hot reload retains an accepted destination before it paints', async ({ page }) => {
    await page.goto(`http://localhost:${port}/`);
    await waitForHydration(page);
    await page.getByRole('button', { name: 'Start suspended navigation' }).click();
    await expect(page.getByTestId('accepted')).toHaveText('true');
    await expect(page.getByRole('button', { name: 'Finish suspended navigation' })).toBeVisible();
    const reloaded = page.waitForResponse(
      (response) => response.url().includes('/RSC/') && response.request().method() === 'GET',
    );
    modifyFile(
      standaloneDir,
      'src/pages/suspended.tsx',
      'Suspended destination',
      'Updated suspended destination',
    );
    const response = await reloaded;
    expect(response.url()).toContain('suspended');
    await page.getByRole('button', { name: 'Finish suspended navigation' }).click();
    await expect(page).toHaveURL(`http://localhost:${port}/suspended`);
    await expect(page.getByRole('heading')).toHaveText('Updated suspended destination');
    await expect(page.getByText('Client ready')).toBeVisible();
  });

  test('shows an error thrown by a static page', async ({ page }) => {
    const overlay = page.locator('vite-error-overlay');
    createFile(
      standaloneDir,
      'src/pages/broken.tsx',
      "export default async function BrokenPage() {\n  throw new Error('first error');\n}\n",
    );
    const url = `http://localhost:${port}/broken`;
    await expect.poll(async () => (await page.request.get(url)).status()).toBe(500);
    await page.goto(url);
    await expect(overlay).toContainText('first error');

    modifyFile(
      standaloneDir,
      'src/pages/broken.tsx',
      "throw new Error('first error');",
      'return <p>Repaired</p>;',
    );
    await expect(page.getByText('Repaired')).toBeVisible();
    await expect(overlay).toHaveCount(0);
    await waitForHydration(page);

    modifyFile(
      standaloneDir,
      'src/pages/broken.tsx',
      'return <p>Repaired</p>;',
      "throw new Error('second error');",
    );
    await expectNoFullReloadFor(page);
    await expect(overlay).toContainText('second error');

    modifyFile(
      standaloneDir,
      'src/pages/broken.tsx',
      "throw new Error('second error');",
      'return <p>Repaired again</p>;',
    );
    await expect(page.getByText('Repaired again')).toBeVisible();
    await expect(overlay).toHaveCount(0);
  });

  test('recovers from an error after a navigation', async ({ page }) => {
    await page.goto(`http://localhost:${port}/`);
    await waitForHydration(page);
    modifyFile(
      standaloneDir,
      'src/pages/about.tsx',
      'return (',
      "throw new Error('about error');\n  return (",
    );
    await expectNoFullReloadFor(page);
    await page.getByTestId('about').click();
    await expect(page.locator('vite-error-overlay')).toContainText('about error');

    modifyFile(standaloneDir, 'src/pages/about.tsx', "throw new Error('about error');\n", '');
    await expect(page.getByTestId('home')).toBeVisible();
    await expect(page.locator('vite-error-overlay')).toHaveCount(0);
  });

  test('recovers from an error thrown by a dynamic page', async ({ page }) => {
    await page.goto(`http://localhost:${port}/about`);
    await waitForHydration(page);
    modifyFile(standaloneDir, 'src/pages/about.tsx', "render: 'static'", "render: 'dynamic'");
    await expectNoFullReloadFor(page);

    modifyFile(
      standaloneDir,
      'src/pages/about.tsx',
      'return (',
      "throw new Error('dynamic error');\n  return (",
    );
    await expectNoFullReloadFor(page);
    await expect(page.getByText('dynamic error')).toBeVisible();

    modifyFile(standaloneDir, 'src/pages/about.tsx', "throw new Error('dynamic error');\n", '');
    await expect(page.getByTestId('home')).toBeVisible();
  });

  test('css modules', async ({ page }) => {
    await page.goto(`http://localhost:${port}/css-modules`);
    await waitForHydration(page);
    await expect(page.getByTestId('css-modules-header')).toHaveText('CSS Modules');
    await expect(page.getByTestId('count')).toHaveText('0');
    await page.getByTestId('increment').click();
    await expect(page.getByTestId('count')).toHaveText('1');
    await expectBackgroundColor(page, '[data-testid="css-modules-header"]', 'rgb(0, 128, 0)');
    modifyFile(
      standaloneDir,
      'src/pages/css-modules.module.css',
      'background-color: green;',
      'background-color: yellow;',
    );
    await expectNoFullReloadFor(page);
    await expectBackgroundColor(page, '[data-testid="css-modules-header"]', 'rgb(255, 255, 0)');
    await expect(page.getByTestId('count')).toHaveText('1');
  });

  test('css modules in client components with a reload (#1328)', async ({ page }) => {
    await page.goto(`http://localhost:${port}/css-modules-client`);
    await waitForHydration(page);
    await expect(page.getByTestId('css-modules-client')).toHaveText('Hello');
    await expectBackgroundColor(page, '[data-testid="css-modules-client"]', 'rgb(255, 0, 0)');

    modifyFile(
      standaloneDir,
      'src/pages/css-modules-client.module.css',
      'background-color: red;',
      'background-color: blue;',
    );
    await expectNoFullReloadFor(page);
    await expectBackgroundColor(page, '[data-testid="css-modules-client"]', 'rgb(0, 0, 255)');

    await page.reload();
    await expectBackgroundColor(page, '[data-testid="css-modules-client"]', 'rgb(0, 0, 255)');
  });

  test('indirect client components (#1491)', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`http://localhost:${port}/`);
    await waitForHydration(page);
    await expect(page.getByTestId('count')).toHaveText('0');
    await page.getByTestId('increment').click();
    await expect(page.getByTestId('count')).toHaveText('1');
    await expect(page.getByTestId('mesg')).toHaveText('Mesg 1000');
    // Client component HMR
    modifyFile(standaloneDir, 'src/components/message.tsx', 'Mesg 1000', 'Mesg 1001');
    await expect(page.getByTestId('mesg')).toHaveText('Mesg 1001');
    await expectNoFullReloadFor(page);
    await expect(page.getByTestId('count')).toHaveText('1');
    await page.getByTestId('increment').click();
    await expect(page.getByTestId('count')).toHaveText('2');
    // Browser refresh
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByTestId('mesg')).toHaveText('Mesg 1001');
    await expect(page.getByTestId('count')).toHaveText('0');
    await page.getByTestId('increment').click();
    await expect(page.getByTestId('count')).toHaveText('1');
    expect(errors.join('\n')).not.toContain('hydration-mismatch');
  });

  test('restart server when waku config changed', async ({ request }) => {
    const res = await request.get(`http://localhost:${port}/__test_edit`);
    expect(await res.text()).not.toEqual('ok');
    // add middleware to verify the config is reloaded
    modifyFile(
      standaloneDir,
      'waku.config.ts',
      'defineConfig({})',
      `\
defineConfig({
  vite: {
    plugins: [
      [
        {
          name: 'test',
          configureServer(server) {
            server.middlewares.use((req, res, next) => {
              if (req.url === "/__test_edit") {
                res.end("ok");
                return;
              }
              next();
            });
          }
        }
      ]
    ]
  }
})
`,
    );
    // wait for restart
    await expect(async () => {
      const res = await request.get(`http://localhost:${port}/__test_edit`);
      expect(await res.text()).toEqual('ok');
    }).toPass({ timeout: 10_000 });
  });

  test('applies a waku config edit made while the server restarts', async ({ request }) => {
    const createConfig = (version: string, loadTime: number) =>
      createFile(
        standaloneDir,
        'waku.config.ts',
        `import { defineConfig } from 'waku/config';

console.log('loading waku config ${version}');
await new Promise((resolve) => setTimeout(resolve, ${loadTime}));

export default defineConfig({
  vite: {
    plugins: [
      {
        name: 'test-version',
        configureServer(server) {
          const { restart } = server;
          server.restart = async () => {
            await restart();
            console.log('restart finished');
          };
          server.middlewares.use('/__test_version', (_req, res) => res.end('${version}'));
        },
      },
    ],
  },
});
`,
      );
    const expectVersion = (version: string) =>
      expect(async () => {
        const res = await request.get(`http://localhost:${port}/__test_version`);
        expect(await res.text()).toBe(version);
      }).toPass({ timeout: 10_000 });

    // The slow load leaves time to edit the config after the server has read it.
    // The watcher reports no event for an edit made before its first scan.
    createConfig('slow', 500);
    await expectVersion('slow');
    serverOutput = '';
    createFile(standaloneDir, '.env', 'TEST_MESSAGE=restart\n');
    await expect
      .poll(() => serverOutput, { intervals: [50] })
      .toContain('loading waku config slow');
    createConfig('edited', 0);
    await expectVersion('edited');
    // The edit requests a second restart, which must not finish before the first one.
    await expect.poll(() => serverOutput).toContain('restart finished');
    expect(serverOutput.split('restart finished')[0]).toContain('ready: Listening');
  });

  test('keeps the server running when a restart fails', async ({ request }) => {
    const createConfig = (version: string, setup = '') =>
      createFile(
        standaloneDir,
        'waku.config.ts',
        `import { defineConfig } from 'waku/config';

export default defineConfig({
  vite: {
    plugins: [
      {
        name: 'test-config-version',
        configureServer(server) {
          ${setup}
          server.middlewares.use('/__test_config_version', (_req, res) => res.end('${version}'));
        },
      },
    ],
  },
});
`,
      );
    const getVersion = async () =>
      (await request.get(`http://localhost:${port}/__test_config_version`)).text();

    createConfig('working');
    await expect(async () => expect(await getVersion()).toBe('working')).toPass({
      timeout: 10_000,
    });

    createConfig('broken', `throw new Error('plugin failed');`);
    await expect.poll(() => serverOutput).toContain('Error: plugin failed');
    expect(await getVersion()).toBe('working');

    // The slow load leaves time to fix the config before it fails.
    createFile(
      standaloneDir,
      'waku.config.ts',
      `console.log('loading failing config');
await new Promise((resolve) => setTimeout(resolve, 500));
throw new Error('config failed');
`,
    );
    await expect.poll(() => serverOutput, { intervals: [50] }).toContain('loading failing config');
    createConfig('fixed');
    await expect(async () => expect(await getVersion()).toBe('fixed')).toPass({
      timeout: 10_000,
    });
  });

  test('applies a .env edit made while plugins set up the server', async ({ request }) => {
    createFile(standaloneDir, '.env', 'TEST_MESSAGE=first\n');
    createFile(
      standaloneDir,
      'waku.config.ts',
      `import { defineConfig } from 'waku/config';

export default defineConfig({
  vite: {
    plugins: [
      {
        name: 'test-slow-setup',
        async configureServer(server) {
          // By now the watcher reports edits, so Vite can restart a half-started server.
          await new Promise((resolve) => setTimeout(resolve, 500));
          console.log('setting up with ' + process.env.TEST_MESSAGE);
          await new Promise((resolve) => setTimeout(resolve, 1000));
          server.middlewares.use('/__test_message', (_req, res) =>
            res.end(process.env.TEST_MESSAGE),
          );
        },
      },
    ],
  },
});
`,
    );
    const expectMessage = (message: string) =>
      expect(async () => {
        const res = await request.get(`http://localhost:${port}/__test_message`);
        expect(await res.text()).toBe(message);
      }).toPass({ timeout: 10_000 });

    await expectMessage('first');
    serverOutput = '';
    createFile(standaloneDir, '.env', 'TEST_MESSAGE=second\n');
    await expect.poll(() => serverOutput, { intervals: [50] }).toContain('setting up with second');
    createFile(standaloneDir, '.env', 'TEST_MESSAGE=third\n');
    await expectMessage('third');
    // Vite's own restart would leave a second server running.
    expect(serverOutput).not.toContain('server restarted');
  });

  test('applies a .env edit made while the old server closes', async ({ request }) => {
    createFile(standaloneDir, '.env', 'TEST_MESSAGE=first\n');
    createFile(
      standaloneDir,
      'waku.config.ts',
      `import { defineConfig } from 'waku/config';

export default defineConfig({
  vite: {
    plugins: [
      {
        name: 'test-slow-close',
        configureServer(server) {
          const message = process.env.TEST_MESSAGE;
          server.middlewares.use('/__test_close', (_req, res) => res.end(message));
        },
        async closeBundle() {
          console.log('closing the old server');
          await new Promise((resolve) => setTimeout(resolve, 1000));
        },
      },
    ],
  },
});
`,
    );
    const expectMessage = (message: string) =>
      expect(async () => {
        const res = await request.get(`http://localhost:${port}/__test_close`);
        expect(await res.text()).toBe(message);
      }).toPass({ timeout: 10_000 });

    await expectMessage('first');
    serverOutput = '';
    createFile(standaloneDir, '.env', 'TEST_MESSAGE=second\n');
    await expect.poll(() => serverOutput, { intervals: [50] }).toContain('closing the old server');
    // The new server watches files by now, but the old one still holds the port.
    createFile(standaloneDir, '.env', 'TEST_MESSAGE=third\n');
    await expectMessage('third');
  });

  test('restarts when a plugin calls the restart function it saved during setup', async ({
    request,
  }) => {
    createFile(
      standaloneDir,
      'waku.config.ts',
      `import { defineConfig } from 'waku/config';

export default defineConfig({
  vite: {
    plugins: [
      {
        name: 'test-saved-restart',
        configureServer(server) {
          const { restart } = server;
          const setupCount = (globalThis.__testSetupCount ?? 0) + 1;
          globalThis.__testSetupCount = setupCount;
          server.middlewares.use('/__test_setup_count', (_req, res) => res.end(String(setupCount)));
          server.middlewares.use('/__test_restart', (_req, res) => {
            res.end();
            restart();
          });
        },
      },
    ],
  },
});
`,
    );
    const getSetupCount = async () => {
      const res = await request.get(`http://localhost:${port}/__test_setup_count`);
      const count = Number(await res.text());
      expect(count).toBeGreaterThan(0);
      return count;
    };

    let initialCount = 0;
    await expect(async () => {
      initialCount = await getSetupCount();
    }).toPass({ timeout: 10_000 });
    await request.get(`http://localhost:${port}/__test_restart`);
    await expect(async () => {
      expect(await getSetupCount()).toBeGreaterThan(initialCount);
    }).toPass({ timeout: 10_000 });
  });

  test('reload environment variables when .env changes', async ({ request }) => {
    // Create initial .env file with only one variable
    createFile(standaloneDir, '.env', 'TEST_MESSAGE=Hello from initial .env\n');

    // Add middleware to expose env vars
    // Use createFile instead of modifyFile because a previous test may have
    // already replaced the original defineConfig({}) content.
    createFile(
      standaloneDir,
      'waku.config.ts',
      `import { defineConfig } from 'waku/config';

const configMessage = process.env.TEST_MESSAGE;

export default defineConfig({
  vite: {
    plugins: [
      [
        {
          name: 'test-env',
          configureServer(server) {
            server.middlewares.use((req, res, next) => {
              if (req.url === "/__test_env") {
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({
                  configMessage,
                  testMessage: process.env.TEST_MESSAGE,
                  appVersion: process.env.APP_VERSION,
                  newFeature: process.env.NEW_FEATURE,
                }));
                return;
              }
              next();
            });
          }
        }
      ]
    ]
  }
});
`,
    );

    // Wait for server restart after config change
    await expect(async () => {
      const res = await request.get(`http://localhost:${port}/__test_env`);
      expect(res.status()).toBe(200);
      const data = await res.json();
      expect(data.testMessage).toEqual('Hello from initial .env');
      expect(data.appVersion).toBeUndefined();
      expect(data.newFeature).toBeUndefined();
    }).toPass({ timeout: 20_000 });

    // Add a new env variable
    createFile(standaloneDir, '.env', 'TEST_MESSAGE=Hello from initial .env\nAPP_VERSION=1.0.0\n');

    // Wait for server restart and verify new env var is available
    await expect(async () => {
      const res = await request.get(`http://localhost:${port}/__test_env`);
      expect(res.status()).toBe(200);
      const data = await res.json();
      expect(data.testMessage).toEqual('Hello from initial .env');
      expect(data.appVersion).toEqual('1.0.0');
      expect(data.newFeature).toBeUndefined();
    }).toPass({ timeout: 20_000 });

    // Add another new env variable
    createFile(
      standaloneDir,
      '.env',
      'TEST_MESSAGE=Hello from initial .env\nAPP_VERSION=1.0.0\nNEW_FEATURE=enabled\n',
    );

    // Verify the newly added env var is available
    await expect(async () => {
      const res = await request.get(`http://localhost:${port}/__test_env`);
      expect(res.status()).toBe(200);
      const data = await res.json();
      expect(data.testMessage).toEqual('Hello from initial .env');
      expect(data.appVersion).toEqual('1.0.0');
      expect(data.newFeature).toEqual('enabled');
    }).toPass({ timeout: 20_000 });

    createFile(
      standaloneDir,
      '.env',
      'TEST_MESSAGE=Hello from edited .env\nAPP_VERSION=1.0.0\nNEW_FEATURE=enabled\n',
    );

    await expect(async () => {
      const res = await request.get(`http://localhost:${port}/__test_env`);
      expect(res.status()).toBe(200);
      const data = await res.json();
      expect(data.testMessage).toEqual('Hello from edited .env');
      expect(data.configMessage).toEqual('Hello from edited .env');
    }).toPass({ timeout: 20_000 });
  });
});

test.describe('minimal hot reload', () => {
  let port: number;
  let stopApp: (() => Promise<void>) | undefined;

  test.beforeAll(async () => {
    rmSync(minimalHmrFixtureDir, { recursive: true, force: true });
    cpSync(minimalFixtureSrc, minimalHmrFixtureDir, {
      recursive: true,
      filter: (src) => src !== minimalDistDir && !src.startsWith(minimalDistDir + sep),
    });
    ({ port, stopApp } = await startMinimalHmrApp('DEV'));
  });

  test.afterAll(async () => {
    await stopApp?.();
    rmSync(minimalHmrFixtureDir, { recursive: true, force: true });
  });

  test('refreshes the active RSC and invalidates the Root cache', async ({ page }) => {
    await page.goto(`http://localhost:${port}/`);
    await waitForHydration(page);
    await page.getByRole('button', { name: 'Increment' }).click();
    await expect(page.getByTestId('count')).toHaveText('Count: 1');
    await page.getByRole('button', { name: 'Refetch' }).click();
    await expect(page.getByTestId('title')).toHaveText('Hello refetched');

    const appFile = join(minimalHmrFixtureDir, 'src/components/app.tsx');
    const original = readFileSync(appFile, 'utf-8');
    writeFileSync(appFile, original.replace('Hello {name}', 'Hello HMR {name}'));

    await expectNoFullReloadFor(page);
    await expect(page.getByTestId('title')).toHaveText('Hello HMR refetched');
    await expect(page.getByTestId('count')).toHaveText('Count: 1');

    await page.evaluate(() => {
      (
        globalThis as typeof globalThis & {
          __WAKU_TEST_REMOUNT_ROOT__?: () => void;
        }
      ).__WAKU_TEST_REMOUNT_ROOT__?.();
    });
    await expect(page.getByTestId('title')).toHaveText('Hello HMR Waku');
    await expect(page.getByTestId('count')).toHaveText('Count: 0');

    await page.getByRole('button', { name: 'Refetch' }).click();
    await expect(page.getByTestId('title')).toHaveText('Hello HMR refetched');
    await page.evaluate(() => {
      (
        globalThis as typeof globalThis & {
          __WAKU_TEST_REMOUNT_ROOT__?: () => void;
        }
      ).__WAKU_TEST_REMOUNT_ROOT__?.();
    });
    await expect(page.getByTestId('title')).toHaveText('Hello HMR Waku');

    writeFileSync(appFile, original.replace('Hello {name}', 'Hello HMR2 {name}'));
    await expectNoFullReloadFor(page);
    await expect(page.getByTestId('title')).toHaveText('Hello HMR2 Waku');
  });
});
