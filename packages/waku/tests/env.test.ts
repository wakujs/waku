import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { getEnv, setAllEnv } from '../src/lib/env.js';

beforeEach(() => {
  vi.stubGlobal('__WAKU_SERVER_ENV__', undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('reads only strings from the environment', () => {
  expect(getEnv('NAME')).toBeUndefined();
  setAllEnv({ NAME: 'value', BINDING: { fetch: () => {} }, MAX_ITEMS: 10 });
  expect(getEnv('NAME')).toBe('value');
  expect(getEnv('BINDING')).toBeUndefined();
  expect(getEnv('MAX_ITEMS')).toBeUndefined();
  expect(getEnv('toString')).toBeUndefined();
});

test('reads the current value of a variable', () => {
  const env: Record<string, unknown> = { NAME: 'before' };
  setAllEnv(env);
  env.NAME = 'after';
  expect(getEnv('NAME')).toBe('after');
});
