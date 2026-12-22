import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'waku/config';

export default defineConfig({
  vite: {
    environments: {
      rsc: {
        optimizeDeps: { include: ['hono/tiny'] },
        build: {
          rolldownOptions: {
            platform: 'neutral',
            // Built next to Waku's own entry, as dist/server/worker.js
            input: { worker: './src/worker.ts' },
          },
        },
      },
      ssr: {
        optimizeDeps: { include: ['waku > rsc-html-stream/server'] },
        build: { rolldownOptions: { platform: 'neutral' } },
      },
    },
    plugins: [
      cloudflare({
        viteEnvironment: { name: 'rsc', childEnvironments: ['ssr'] },
        inspectorPort: false,
      }),
      {
        // The Cloudflare plugin points `main` at Waku's entry (index.js),
        // which doesn't export the Durable Object classes.
        name: 'worker-main',
        generateBundle: {
          order: 'post',
          handler(_options, bundle) {
            const asset = bundle['wrangler.json'];
            if (asset?.type === 'asset') {
              asset.source = JSON.stringify({
                ...JSON.parse(String(asset.source)),
                main: 'worker.js',
              });
            }
          },
        },
      },
    ],
  },
});
