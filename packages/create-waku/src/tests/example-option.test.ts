import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('authenticates GitHub API requests with GITHUB_TOKEN', async () => {
  vi.stubEnv('GITHUB_TOKEN', 'test-token');
  const requests: [string, string | null][] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    requests.push([url, new Headers(init?.headers).get('Authorization')]);
    return Response.json({ default_branch: 'main' });
  });
  const { parseExampleOption } = await import('../helpers/example-option.js');
  await parseExampleOption('https://github.com/wakujs/waku-examples');
  expect(requests).toEqual([
    ['https://api.github.com/repos/wakujs/waku-examples', 'Bearer test-token'],
    [
      'https://api.github.com/repos/wakujs/waku-examples/contents/package.json?ref=main',
      'Bearer test-token',
    ],
  ]);
});
