import { expectType } from 'ts-expect';
import { expect, test } from 'vitest';
import { type Config, defineConfig } from '../src/config.js';

test('defineConfig', async () => {
  expect(defineConfig({})).toEqual({});
});

expectType<Config>(defineConfig({}));

// @ts-expect-error This is supposed to verify ts-expect works.
expectType<undefined>(defineConfig({}));
