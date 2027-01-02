import { expect, test } from 'vitest';
import { getEnv, setAllEnv } from '../src/lib/env.js';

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
