import { tryGetContext } from 'hono/context-storage';
import type { Unstable_ServerEnhancer as ServerEnhancer } from 'waku/server';

const nonceEnhancer: ServerEnhancer = (handlers) => ({
  ...handlers,
  handleRequest: (input, utils) => {
    const nonce = tryGetContext()?.get('secureHeadersNonce');
    if (typeof nonce !== 'string') {
      return handlers.handleRequest(input, utils);
    }
    return handlers.handleRequest(input, {
      ...utils,
      renderHtml: (stream, html, options) => utils.renderHtml(stream, html, { ...options, nonce }),
      renderHtmlFallback: (options) => utils.renderHtmlFallback({ ...options, nonce }),
    });
  },
});

export default nonceEnhancer;
