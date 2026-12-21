import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'waku/config';

// `waku dev` sets NODE_ENV to development before it loads this file.
// The plugin runs `waku dev` in workerd only. `waku build` runs without it,
// because the plugin's build would need the Durable Object classes in Waku's
// server entry, which only exports the request handler.
const dev = process.env.NODE_ENV === 'development';

export default defineConfig({
  vite: {
    environments: {
      rsc: {
        optimizeDeps: { include: ['hono/tiny'] },
        build: {
          rolldownOptions: {
            platform: 'neutral',
            external: ['cloudflare:workers'],
          },
        },
      },
      ssr: {
        optimizeDeps: { include: ['waku > rsc-html-stream/server'] },
        build: { rolldownOptions: { platform: 'neutral' } },
      },
    },
    plugins: dev
      ? [
          cloudflare({
            viteEnvironment: { name: 'rsc', childEnvironments: ['ssr'] },
            config: { main: './src/dev-worker.ts' },
            inspectorPort: false,
          }),
        ]
      : [],
  },
});
