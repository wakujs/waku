import { createElement } from 'react';
import { renderToReadableStream } from 'react-dom/server.edge';
import { DEV_BUILD_ID } from '../constants.js';

// DEV: hold the stream ~5s so React's late debug-channel chunks settle before close. https://github.com/wakujs/waku/pull/2154
const createInitialRscEntryCode = (debugId: string | undefined) =>
  `
  (() => {
    const e = {};
    e.response = Promise.resolve(new Response(new ReadableStream({
      start(c) {
        const d = Array.isArray(window.__FLIGHT_DATA) ? window.__FLIGHT_DATA : (window.__FLIGHT_DATA = []);
        const t = new TextEncoder();
        const f = (s) => c.enqueue(typeof s === 'string' ? t.encode(s) : s);
        d.forEach(f);
        d.length = 0;
        d.push = f;
        const close = ${import.meta.env.DEV ? '() => setTimeout(() => c.close(), 5000)' : '() => c.close()'};
        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', close);
        } else {
          close();
        }
      }
    })));
    ${debugId ? `e.debugId = ${JSON.stringify(debugId)};` : ''}
    return e;
  })()
`
    .split('\n')
    .map((line) => line.trim())
    .join('');

const getRecoveryBuildId = (): string | undefined => {
  const buildId = import.meta.env?.WAKU_BUILD_ID;
  if (!buildId || buildId === DEV_BUILD_ID) {
    return undefined;
  }
  return buildId;
};

// https://github.com/wakujs/waku/issues/2238
// Must run before the bootstrap import. Defer reload until DOMContentLoaded
// (streaming HTML is unreliable). Persist a build-id marker so a broken build
// cannot loop forever.
const LEAVING_WINDOW_MS = 5000;

const getVersionSkewRecoveryCode = (): string => {
  const buildId = getRecoveryBuildId();
  if (!buildId) {
    return '';
  }
  return `
    {
      let leavingUntil = 0;
      window.addEventListener('beforeunload', function () {
        leavingUntil = Infinity;
        setTimeout(function () {
          if (leavingUntil === Infinity) {
            leavingUntil = Date.now() + ${LEAVING_WINDOW_MS};
          }
        });
      });
      window.addEventListener('pageshow', function (e) {
        if (e.persisted) {
          leavingUntil = 0;
        }
      });
      window.addEventListener('vite:preloadError', function (e) {
        if (Date.now() < leavingUntil) {
          return;
        }
        var key = 'waku:preload-error-build-id';
        var canRetry = false;
        try {
          canRetry = sessionStorage.getItem(key) !== ${JSON.stringify(buildId)};
          sessionStorage.setItem(key, ${JSON.stringify(buildId)});
        } catch {
          canRetry = false;
        }
        if (!canRetry) {
          return;
        }
        e.preventDefault();
        var reload = function () {
          window.location.reload();
        };
        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', reload);
        } else {
          reload();
        }
      });
    }
  `;
};

// Bare import() does not fire vite:preloadError; mirror __vitePreload so the
// recovery listener above runs. https://github.com/wakujs/waku/issues/2238
export function createBootstrapScriptContent(entryUrl: string): string {
  const entryImport = `import(${JSON.stringify(entryUrl)})`;
  if (!getRecoveryBuildId()) {
    return `${entryImport};`;
  }
  return `${entryImport}.catch((err) => {
    var e = new Event('vite:preloadError', { cancelable: true });
    e.payload = err;
    window.dispatchEvent(e);
    if (!e.defaultPrevented) {
      throw err;
    }
  });`;
}

export function getBootstrapPreamble(options: {
  hydrate: boolean;
  initialRsc: boolean;
  debugId?: string | undefined;
}) {
  return `
    ${getVersionSkewRecoveryCode()}
    ${options.hydrate ? 'globalThis.__WAKU_HYDRATE__ = true;' : ''}
    ${
      options.initialRsc
        ? `
    globalThis.__WAKU_INITIAL_RSC__ = ${createInitialRscEntryCode(
      options.debugId,
    )};
    `
        : ''
    }
  `
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

export async function createHtmlFallback(
  html: string,
  entryUrl: string,
  options?: {
    nonce?: string | undefined;
    extraScriptContent?: string | undefined;
  },
) {
  const script =
    getBootstrapPreamble({ hydrate: false, initialRsc: false }) +
    createBootstrapScriptContent(entryUrl) +
    (options?.extraScriptContent || '');
  const stream = await renderToReadableStream(
    createElement('script', { nonce: options?.nonce }, script),
  );
  const scriptHtml = await new Response(stream).text();
  return html.replace('</body>', () => `${scriptHtml}</body>`);
}
