import { describe, expect, test } from 'vitest';
import {
  decodeRscPath,
  decodeServerFunctionId,
  encodeRscPath,
  encodeServerFunctionId,
} from '../src/lib/utils-isomorphic/rsc-path.js';
import {
  isRoutePath,
  pathnameToRoutePath,
} from '../src/router/isomorphic-utils/route-path.js';
import {
  decodeRoutePath,
  decodeSliceId,
  encodeRequestedRoutePath,
  encodeRoutePath,
  encodeSliceId,
  getRouteSlotId,
  getSliceSlotId,
  isRouteSlotId,
  isSliceSlotId,
  parseRoutePath,
} from '../src/router/isomorphic-utils/router-protocol.js';

describe('encodeRscPath', () => {
  test('encodes rscPath', () => {
    expect(encodeRscPath('')).toBe('_.txt');
    expect(encodeRscPath('foo')).toBe('foo.txt');
    expect(encodeRscPath('foo/')).toBe('foo/_.txt');
    expect(encodeRscPath('/foo')).toBe('_/foo.txt');
    expect(encodeRscPath('/foo/')).toBe('_/foo/_.txt');
  });

  test('encodes rscPath with underscore at boundaries', () => {
    expect(encodeRscPath('_foo')).toBe('__foo.txt');
    expect(encodeRscPath('foo_')).toBe('foo__.txt');
    expect(encodeRscPath('_foo_')).toBe('__foo__.txt');
    expect(encodeRscPath('_')).toBe('___.txt');
    expect(encodeRscPath('__')).toBe('____.txt');
    expect(encodeRscPath('_/')).toBe('__/_.txt');
    expect(encodeRscPath('/_')).toBe('_/__.txt');
  });

  test('throws for an rscPath that a URL path does not keep', () => {
    for (const rscPath of [
      'a?b',
      'a#b',
      'a\\b',
      'a\nb',
      '../a',
      'a/./b',
      '%2e%2e/a',
    ]) {
      expect(() => encodeRscPath(rscPath), rscPath).toThrow('Invalid rscPath');
    }
  });
});

describe('decodeRscPath', () => {
  test('decodes rscPath', () => {
    expect(decodeRscPath('_.txt')).toBe('');
    expect(decodeRscPath('foo.txt')).toBe('foo');
    expect(decodeRscPath('foo/_.txt')).toBe('foo/');
    expect(decodeRscPath('_/foo.txt')).toBe('/foo');
    expect(decodeRscPath('_/foo/_.txt')).toBe('/foo/');
  });

  test('decodes rscPath with underscore at boundaries', () => {
    expect(decodeRscPath('__foo.txt')).toBe('_foo');
    expect(decodeRscPath('foo__.txt')).toBe('foo_');
    expect(decodeRscPath('__foo__.txt')).toBe('_foo_');
    expect(decodeRscPath('___.txt')).toBe('_');
    expect(decodeRscPath('____.txt')).toBe('__');
    expect(decodeRscPath('__/_.txt')).toBe('_/');
    expect(decodeRscPath('_/__.txt')).toBe('/_');
  });

  test('throws on invalid rscPath', () => {
    expect(() => decodeRscPath('foo')).toThrow();
  });

  test('throws unless encodeRscPath returns the input', () => {
    for (const encoded of ['.txt', '__.txt', '_foo.txt', 'foo_.txt']) {
      expect(() => decodeRscPath(encoded), encoded).toThrow();
    }
  });

  test('throws for an rscPath that encodeRscPath refuses', () => {
    expect(() => decodeRscPath('a%2f..%2fb.txt')).toThrow();
  });
});

describe('encodeServerFunctionId', () => {
  test('encodes serverFunctionId', () => {
    expect(encodeServerFunctionId('foo#bar')).toBe('F/foo/bar');
  });

  test('encodes serverFunctionId with underscore prefix', () => {
    expect(encodeServerFunctionId('_foo#bar')).toBe('F/__foo/bar');
  });

  test('throws on invalid serverFunctionId', () => {
    expect(() => encodeServerFunctionId('foo#bar/baz')).toThrow();
  });
});

describe('decodeServerFunctionId', () => {
  test('decodes serverFunctionId', () => {
    expect(decodeServerFunctionId('F/foo/bar')).toBe('foo#bar');
  });

  test('decodes serverFunctionId with underscore prefix', () => {
    expect(decodeServerFunctionId('F/__foo/bar')).toBe('_foo#bar');
  });

  test('returns null on invalid serverFunctionId', () => {
    expect(decodeServerFunctionId('foo/bar')).toBe(null);
  });

  test('throws unless encodeServerFunctionId returns the input', () => {
    for (const encoded of ['F/foo', 'F/_foo/bar', 'F//foo/bar']) {
      expect(() => decodeServerFunctionId(encoded), encoded).toThrow();
    }
  });
});

describe('pathnameToRoutePath', () => {
  test('canonicalizes trailing slash and index.html', () => {
    expect(pathnameToRoutePath('/')).toBe('/');
    expect(pathnameToRoutePath('/foo')).toBe('/foo');
    expect(pathnameToRoutePath('/foo/')).toBe('/foo');
    expect(pathnameToRoutePath('/index.html')).toBe('/');
    expect(pathnameToRoutePath('/foo/index.html')).toBe('/foo');
  });

  test('throws on invalid pathname', () => {
    expect(() => pathnameToRoutePath('foo')).toThrow();
  });
});

describe('isRoutePath', () => {
  test('rejects a dot segment that percent-decoding reveals', () => {
    for (const pathname of ['/x/..%2fy', '/x/%2E%2e%2Fy', '/x%5c..%5cy']) {
      expect(isRoutePath(pathname), pathname).toBe(false);
    }
    for (const pathname of ['/x/a%2fb', '/x/..y%2f...']) {
      expect(isRoutePath(pathname), pathname).toBe(true);
    }
  });
});

describe('encodeRoutePath', () => {
  test('encodes routePath', () => {
    expect(encodeRoutePath('/')).toBe('R/_root');
    expect(encodeRoutePath('/foo')).toBe('R/foo');
    expect(encodeRoutePath('/foo/bar')).toBe('R/foo/bar');
  });

  test('throws on invalid routePath', () => {
    expect(() => encodeRoutePath('foo')).toThrow();
    expect(() => encodeRoutePath('/foo/')).toThrow();
    expect(() => encodeRoutePath('/index.html')).toThrow();
    expect(() => encodeRoutePath('/foo/index.html')).toThrow();
    expect(() => encodeRoutePath('/foo/..%2fbar')).toThrow();
  });
});

describe('decodeRoutePath', () => {
  test('decodes routePath', () => {
    expect(decodeRoutePath('R/_root')).toBe('/');
    expect(decodeRoutePath('R/foo')).toBe('/foo');
    expect(decodeRoutePath('R/foo/bar')).toBe('/foo/bar');
  });

  test('throws on invalid routePath', () => {
    expect(() => decodeRoutePath('foo')).toThrow();
  });

  test('throws unless encodeRoutePath returns the input', () => {
    for (const rscPath of [
      'R',
      'R/',
      'Rfoo',
      'R/foo/',
      'R/foo//',
      'R/foo/index.html',
      'R/foo/..%2fbar',
      'R/_foo',
    ]) {
      expect(() => decodeRoutePath(rscPath), rscPath).toThrow();
    }
  });
});

describe('encodeSliceId', () => {
  test('encodes a slice id', () => {
    expect(encodeSliceId('sidebar')).toBe('S/sidebar');
    expect(encodeSliceId('tooltip/a..b')).toBe('S/tooltip/a..b');
    expect(encodeSliceId('tooltip/caf\u00e9 1')).toBe(
      'S/tooltip/caf%C3%A9%201',
    );
  });

  test('decodes only the spelling encodeSliceId produces', () => {
    expect(decodeSliceId('S/tooltip/caf%C3%A9%201')).toBe(
      'tooltip/caf\u00e9 1',
    );
    expect(decodeSliceId('S/%73ecret')).toBe(null);
    expect(decodeSliceId('S/tooltip/caf%c3%a9')).toBe(null);
    expect(decodeSliceId('S/a%2Fb')).toBe(null);
    expect(decodeSliceId('S/%E0%A4%A')).toBe(null);
    expect(decodeSliceId('R/foo')).toBe(null);
  });

  test('throws on an id that a URL, a proxy or a build would resolve to another path', () => {
    for (const sliceId of [
      '/a',
      'a//b',
      'a/../../x',
      'a/%2E%2e/x',
      'a/.%2E/x',
      'a/./x',
      'a/..%2Fx',
      'a%5c..%5cx',
      'a\\..\\x',
      'a?x',
      'a#x',
      'a%2Fb',
      'a^b',
      'a|b',
      'a\nx',
    ]) {
      expect(() => encodeSliceId(sliceId), sliceId).toThrow();
    }
  });
});

describe('encodeRequestedRoutePath', () => {
  test('encodes a route path as encodeRoutePath does', () => {
    for (const routePath of ['/', '/foo', '/foo/bar', '/_root']) {
      expect(encodeRequestedRoutePath(routePath), routePath).toBe(
        encodeRoutePath(routePath),
      );
    }
  });

  test('encodes any other path into an input that parseRoutePath rejects', () => {
    for (const pathname of [
      '/foo/',
      '/foo/index.html',
      '/_root/',
      '/__foo/',
      '/index.html',
    ]) {
      expect(
        parseRoutePath(encodeRequestedRoutePath(pathname)),
        pathname,
      ).toBeNull();
    }
  });

  test('leaves a path with a dot segment out of the encoded value', () => {
    expect(encodeRequestedRoutePath('/x/..%2f..%2fy')).toBe('R');
  });
});

describe('encodeRoutePath & decodeRoutePath', () => {
  test('escape _ prefix', () => {
    expect(decodeRoutePath(encodeRoutePath('/_root'))).toBe('/_root');
  });
});

describe('slot ids', () => {
  test('slot ids are part of the RSC payload format', () => {
    expect(getRouteSlotId('/')).toBe('route:/');
    expect(getRouteSlotId('/foo/bar')).toBe('route:/foo/bar');
    expect(getSliceSlotId('slice001')).toBe('slice:slice001');
  });

  test('predicates only match ids from their own constructor', () => {
    expect(isRouteSlotId(getRouteSlotId('/foo'))).toBe(true);
    expect(isSliceSlotId(getRouteSlotId('/foo'))).toBe(false);
    expect(isSliceSlotId(getSliceSlotId('foo'))).toBe(true);
    expect(isRouteSlotId(getSliceSlotId('foo'))).toBe(false);
    expect(isRouteSlotId('root')).toBe(false);
    expect(isSliceSlotId('root')).toBe(false);
  });
});
