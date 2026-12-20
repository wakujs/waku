import process from 'node:process';

// Preloaded into the CLI so its GitHub API requests avoid the unauthenticated rate limit.
const { fetch } = globalThis;
const token = process.env.GITHUB_TOKEN;
if (token) {
  globalThis.fetch = (input, init) => {
    if (!String(input).startsWith('https://api.github.com/')) {
      return fetch(input, init);
    }
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return fetch(input, { ...init, headers });
  };
}
