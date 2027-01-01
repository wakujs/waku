import { setServerCallback } from '@vitejs/plugin-rsc/browser';
// src/lib must not import from outside itself. Exception: bootstrap must share Minimal's server function runtime.
import { callServerRsc } from '../../minimal/client-runtime.js';
setServerCallback(callServerRsc);

if (import.meta.hot) {
  import.meta.hot.on('rsc:update', (e) => {
    console.log('[rsc:update]', e);
    globalThis.__WAKU_RSC_RELOAD_LISTENERS__?.forEach((l) => l());
  });
}

import 'virtual:vite-rsc-waku/client-entry';
