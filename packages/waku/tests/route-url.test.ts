import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveRouteHref } from '../src/router/client-core-utils/route-url.js';

describe('resolveRouteHref', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('escapes spaces and non-ASCII and keeps the rest as written', () => {
    vi.stubEnv('WAKU_CONFIG_BASE_PATH', '/');
    expect(resolveRouteHref('/blog/a b')).toBe('/blog/a%20b');
    expect(resolveRouteHref('/blog/café?q=é#é')).toBe(
      '/blog/caf%C3%A9?q=%C3%A9#%C3%A9',
    );
    expect(resolveRouteHref('/blog/caf%C3%A9')).toBe('/blog/caf%C3%A9');
    expect(resolveRouteHref('/.//other.example/x')).toBe('/.//other.example/x');
    expect(resolveRouteHref('?q=é')).toBe('?q=%C3%A9');
    expect(resolveRouteHref('https://example.com/café')).toBe(
      'https://example.com/café',
    );
  });

  it('drops the characters the browser drops', () => {
    vi.stubEnv('WAKU_CONFIG_BASE_PATH', '/');
    expect(resolveRouteHref('/ab\n')).toBe('/ab');
    expect(resolveRouteHref('/a\tb?q=1\r\n#x ')).toBe('/ab?q=1#x');
    expect(resolveRouteHref('/a b \n')).toBe('/a%20b');
    expect(resolveRouteHref('/about\f')).toBe('/about');
    expect(resolveRouteHref('/a b\u0000 ')).toBe('/a%20b');
  });

  it('escapes a long run of spaces in linear time', () => {
    vi.stubEnv('WAKU_CONFIG_BASE_PATH', '/');
    const spaces = ' '.repeat(200_000);
    expect(resolveRouteHref('/x?q=' + spaces + 'x')).toBe(
      '/x?q=' + '%20'.repeat(200_000) + 'x',
    );
  });

  it('replaces a lone surrogate instead of throwing', () => {
    vi.stubEnv('WAKU_CONFIG_BASE_PATH', '/');
    expect(resolveRouteHref('/x\ud800')).toBe('/x%EF%BF%BD');
  });

  it('works without String.prototype.toWellFormed', () => {
    vi.stubEnv('WAKU_CONFIG_BASE_PATH', '/');
    const descriptor = Object.getOwnPropertyDescriptor(
      String.prototype,
      'toWellFormed',
    )!;
    Reflect.deleteProperty(String.prototype, 'toWellFormed');
    try {
      expect(resolveRouteHref('/about')).toBe('/about');
      expect(resolveRouteHref('/caf\u00e9\ud800')).toBe('/caf%C3%A9%EF%BF%BD');
    } finally {
      Object.defineProperty(String.prototype, 'toWellFormed', descriptor);
    }
  });

  it('escapes after adding the base path', () => {
    vi.stubEnv('WAKU_CONFIG_BASE_PATH', '/app/');
    expect(resolveRouteHref('/a b')).toBe('/app/a%20b');
  });
});
