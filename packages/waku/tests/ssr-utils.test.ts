import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { consumeInitialRscEntry } from '../src/lib/utils-client/initial-rsc.js';
import {
  createBootstrapScriptContent,
  createHtmlFallback,
  getBootstrapPreamble,
} from '../src/lib/utils-server/ssr.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('createHtmlFallback', () => {
  it('adds bootstrap code to the shell without enabling SSR or an initial payload', async () => {
    const html = await createHtmlFallback(
      '<html><body></body></html>',
      '/entry.js',
    );
    expect(html).toContain('import("/entry.js");');
    expect(html).not.toContain('__WAKU_HYDRATE__');
    expect(html).not.toContain('__WAKU_INITIAL_RSC__');
  });

  it('escapes the nonce and keeps bootstrap strings inside their script element', async () => {
    const entryUrl = '/</ScRiPt><!--<script>.js';
    const buildId = 'build-</script><!--<script>';
    vi.stubEnv('WAKU_BUILD_ID', buildId);
    const html = await createHtmlFallback(
      '<html><body></body></html>',
      entryUrl,
      {
        nonce: 'nonce"<&',
        extraScriptContent: 'bootstrap.value = "</script><!--<script>";',
      },
    );
    expect(html).toContain('nonce="nonce&quot;&lt;&amp;"');
    expect(html.match(/<\/script>/gi)).toHaveLength(1);
    const script = html.match(/<script[^>]*>([\s\S]*?)<\/script>/)![1]!;
    const imports: string[] = [];
    const listeners = new Map<string, (event: unknown) => void>();
    const sessionStorage = { getItem: vi.fn(), setItem: vi.fn() };
    const bootstrap = { value: '' };
    runInNewContext(script.replace(/import\(/g, 'captureImport('), {
      bootstrap,
      captureImport: (url: string) => {
        imports.push(url);
        return Promise.resolve();
      },
      window: {
        addEventListener: (type: string, listener: (event: unknown) => void) =>
          listeners.set(type, listener),
        location: { reload: vi.fn() },
      },
      document: { readyState: 'complete' },
      sessionStorage,
    });
    expect(imports).toEqual([entryUrl]);
    expect(bootstrap.value).toBe('</script><!--<script>');
    const preventDefault = vi.fn();
    listeners.get('vite:preloadError')!({ preventDefault });
    expect(sessionStorage.setItem).toHaveBeenCalledWith(
      'waku:preload-error-build-id',
      buildId,
    );
    expect(preventDefault).toHaveBeenCalledOnce();
  });
});

it('the client consumes the payload emitted by server bootstrap once', async () => {
  vi.stubEnv('DEV', false);
  vi.stubGlobal('__WAKU_INITIAL_RSC__', undefined);
  const chunks = ['first', new TextEncoder().encode('second')];
  const window = { __FLIGHT_DATA: chunks };
  const code = getBootstrapPreamble({
    hydrate: false,
    initialRsc: true,
    debugId: 'initial-debug-id',
  });
  new Function('window', 'document', code)(window, {
    readyState: 'complete',
  });

  const entry = consumeInitialRscEntry();
  expect(entry?.debugId).toBe('initial-debug-id');
  expect(consumeInitialRscEntry()).toBeUndefined();
  expect(await (await entry!.response).text()).toBe('firstsecond');
});

it('the server bootstrap replaces a __FLIGHT_DATA that is not its array', async () => {
  vi.stubEnv('DEV', false);
  vi.stubGlobal('__WAKU_INITIAL_RSC__', undefined);
  const namedElement = {};
  const window: { __FLIGHT_DATA: unknown } = { __FLIGHT_DATA: namedElement };
  let closeStream = () => {};
  new Function(
    'window',
    'document',
    getBootstrapPreamble({ hydrate: false, initialRsc: true }),
  )(window, {
    readyState: 'loading',
    addEventListener: (_type: string, listener: () => void) => {
      closeStream = listener;
    },
  });

  (window.__FLIGHT_DATA as string[]).push('chunk');
  closeStream();

  expect(await (await consumeInitialRscEntry()!.response).text()).toBe('chunk');
});

describe('createBootstrapScriptContent', () => {
  it('dispatches vite:preloadError on failure when a build id is set', () => {
    vi.stubEnv('WAKU_BUILD_ID', 'test-build');
    const content = createBootstrapScriptContent('/assets/index-abc123.js');
    expect(content).toContain('import("/assets/index-abc123.js").catch');
    expect(content).toContain('vite:preloadError');
    // must be valid JS
    expect(() => new Function(content)).not.toThrow();
  });

  it('escapes the entry url', () => {
    vi.stubEnv('WAKU_BUILD_ID', 'test-build');
    const content = createBootstrapScriptContent('/a"b\\c.js');
    expect(() => new Function(content)).not.toThrow();
  });

  it('emits a terminated bare import without a build id', () => {
    // The trailing semicolon guards the concatenated extraScriptContent
    // against continuing the import expression.
    expect(createBootstrapScriptContent('/assets/index-abc123.js')).toBe(
      'import("/assets/index-abc123.js");',
    );
  });

  it('emits a bare import in dev, where recovery stays off', () => {
    // https://github.com/wakujs/waku/issues/2238
    vi.stubEnv('WAKU_BUILD_ID', 'dev');
    expect(
      createBootstrapScriptContent(
        '/@id/__x00__virtual:vite-rsc/browser-entry',
      ),
    ).toBe('import("/@id/__x00__virtual:vite-rsc/browser-entry");');
  });
});

describe('version skew recovery code', () => {
  it('emits the reload listener when a build id is set', () => {
    vi.stubEnv('WAKU_BUILD_ID', 'test-build');
    const code = getBootstrapPreamble({ hydrate: false, initialRsc: false });
    expect(code).toContain("addEventListener('vite:preloadError'");
    expect(code).toContain('window.location.reload()');
    expect(() => new Function(code)).not.toThrow();
  });

  const runRecoveryCode = (options?: {
    sessionStorage?: Pick<Storage, 'getItem' | 'setItem'>;
    readyState?: DocumentReadyState;
  }) => {
    vi.stubEnv('WAKU_BUILD_ID', 'test-build');
    const code = getBootstrapPreamble({ hydrate: false, initialRsc: false });
    const listeners = new Map<string, ((e: unknown) => void)[]>();
    const win = {
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        listeners.set(type, [...(listeners.get(type) ?? []), fn]);
      },
      location: { reload: vi.fn() },
    };
    const docListeners = new Map<string, (() => void)[]>();
    const doc = {
      readyState: options?.readyState ?? 'complete',
      addEventListener: (type: string, fn: () => void) => {
        docListeners.set(type, [...(docListeners.get(type) ?? []), fn]);
      },
    };
    const backing = new Map<string, string>();
    const storage = options?.sessionStorage ?? {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => void backing.set(k, v),
    };
    new Function('window', 'document', 'sessionStorage', code)(
      win,
      doc,
      storage,
    );
    const preloadError = () => {
      const e = { preventDefault: vi.fn() };
      for (const fn of listeners.get('vite:preloadError') ?? []) {
        fn(e);
      }
      return e;
    };
    const domContentLoaded = () => {
      for (const fn of docListeners.get('DOMContentLoaded') ?? []) {
        fn();
      }
    };
    const fire = (type: string, event: object = {}) => {
      for (const fn of listeners.get(type) ?? []) {
        fn(event);
      }
    };
    return { win, backing, preloadError, domContentLoaded, fire };
  };

  it('waits for the document before reloading mid-stream', () => {
    const { win, preloadError, domContentLoaded } = runRecoveryCode({
      readyState: 'loading',
    });
    const e = preloadError();
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
    expect(win.location.reload).not.toHaveBeenCalled();
    domContentLoaded();
    expect(win.location.reload).toHaveBeenCalledTimes(1);
  });

  it('reloads and marks the event handled on a genuine preload error', () => {
    const { win, backing, preloadError } = runRecoveryCode();
    const e = preloadError();
    expect(win.location.reload).toHaveBeenCalledTimes(1);
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
    expect(backing.get('waku:preload-error-build-id')).toBe('test-build');
  });

  it('does not reload a page that is being left', () => {
    const { win, backing, preloadError, fire } = runRecoveryCode();
    fire('beforeunload');
    const e = preloadError();
    expect(win.location.reload).not.toHaveBeenCalled();
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(backing.has('waku:preload-error-build-id')).toBe(false);
  });

  it('does not reload while a leave prompt holds the page', () => {
    vi.useFakeTimers();
    const { win, preloadError, fire } = runRecoveryCode();
    fire('beforeunload');
    vi.setSystemTime(Date.now() + 60_000);
    preloadError();
    expect(win.location.reload).not.toHaveBeenCalled();
  });

  it('recovers again on a page that stayed after beforeunload', () => {
    vi.useFakeTimers();
    const { win, preloadError, fire } = runRecoveryCode();
    fire('beforeunload');
    vi.advanceTimersByTime(1000);
    preloadError();
    expect(win.location.reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    preloadError();
    expect(win.location.reload).toHaveBeenCalledTimes(1);
  });

  it('recovers again on a page restored from the back/forward cache', () => {
    vi.useFakeTimers();
    const { win, preloadError, fire } = runRecoveryCode();
    fire('beforeunload');
    fire('pageshow', { persisted: false });
    preloadError();
    expect(win.location.reload).not.toHaveBeenCalled();
    fire('pageshow', { persisted: true });
    vi.runAllTimers();
    preloadError();
    expect(win.location.reload).toHaveBeenCalledTimes(1);
  });

  it('gives up after one attempt, so a broken build cannot reload forever', () => {
    const { win, preloadError } = runRecoveryCode();
    preloadError();
    const e = preloadError();
    expect(win.location.reload).toHaveBeenCalledTimes(1);
    expect(e.preventDefault).not.toHaveBeenCalled();
  });

  it('allows one attempt per build id', () => {
    const { win, backing, preloadError } = runRecoveryCode();
    backing.set('waku:preload-error-build-id', 'previous-build');
    preloadError();
    expect(win.location.reload).toHaveBeenCalledTimes(1);
    expect(backing.get('waku:preload-error-build-id')).toBe('test-build');
  });

  // Failing open here would reload forever, because the next document load
  // cannot tell that it already retried.
  it('does not reload when sessionStorage is unavailable', () => {
    const throwing = () => {
      throw new Error('sessionStorage is disabled');
    };
    const { win, preloadError } = runRecoveryCode({
      sessionStorage: { getItem: throwing, setItem: throwing },
    });
    const e = preloadError();
    expect(win.location.reload).not.toHaveBeenCalled();
    expect(e.preventDefault).not.toHaveBeenCalled();
  });

  it('does not reload when the marker cannot be persisted', () => {
    const { win, preloadError } = runRecoveryCode({
      sessionStorage: {
        getItem: () => null,
        setItem: () => {
          throw new Error('quota exceeded');
        },
      },
    });
    preloadError();
    expect(win.location.reload).not.toHaveBeenCalled();
  });

  it('emits nothing without a build id', () => {
    expect(getBootstrapPreamble({ hydrate: false, initialRsc: false })).toBe(
      '',
    );
  });

  it('emits nothing in dev', () => {
    vi.stubEnv('WAKU_BUILD_ID', 'dev');
    expect(getBootstrapPreamble({ hydrate: false, initialRsc: false })).toBe(
      '',
    );
  });
});

describe('getBootstrapPreamble', () => {
  it('registers the recovery listener ahead of everything else', () => {
    vi.stubEnv('WAKU_BUILD_ID', 'test-build');
    const preamble = getBootstrapPreamble({ hydrate: true, initialRsc: true });
    expect(preamble).toContain("addEventListener('vite:preloadError'");
    expect(preamble.indexOf('vite:preloadError')).toBeLessThan(
      preamble.indexOf('__WAKU_HYDRATE__'),
    );
  });

  it('omits the listener without a build id', () => {
    const preamble = getBootstrapPreamble({ hydrate: true, initialRsc: true });
    expect(preamble).not.toContain('vite:preloadError');
    expect(preamble).toContain('__WAKU_HYDRATE__');
  });
  it('provides the initial RSC payload separately from client prefetches', () => {
    const preamble = getBootstrapPreamble({
      hydrate: true,
      initialRsc: true,
      debugId: 'debug-1',
    });
    expect(preamble).toContain('globalThis.__WAKU_INITIAL_RSC__ = (() =>');
    // The initial entry carries the streamed Response and its debug id.
    expect(preamble).toContain('e.response = Promise.resolve(new Response(');
    expect(preamble).toContain('e.debugId = "debug-1";');
  });

  it('omits the initial RSC entry when initialRsc is false', () => {
    vi.stubEnv('WAKU_BUILD_ID', 'test-build');
    expect(
      getBootstrapPreamble({ hydrate: true, initialRsc: false }),
    ).not.toContain('__WAKU_INITIAL_RSC__');
  });

  it('strips indentation but keeps line boundaries', () => {
    // Joining the lines without a separator would let a line comment in any
    // emitted snippet comment out the rest of the script.
    vi.stubEnv('WAKU_BUILD_ID', 'test-build');
    const preamble = getBootstrapPreamble({
      hydrate: true,
      initialRsc: true,
      debugId: 'debug-1',
    });
    expect(preamble).not.toMatch(/^\s|\n\s|\n\n/);
    expect(preamble.split('\n').length).toBeGreaterThan(1);
    expect(() => new Function(preamble)).not.toThrow();
  });

  it('omits the debug id when not provided', () => {
    expect(
      getBootstrapPreamble({ hydrate: true, initialRsc: true }),
    ).not.toContain('e.debugId =');
  });
});
