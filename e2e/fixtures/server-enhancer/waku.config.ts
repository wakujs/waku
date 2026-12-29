import { defineConfig } from 'waku/config';

export default defineConfig({
  unstable_serverEnhancers: ['enhancer-package/server-enhancer'],
});
