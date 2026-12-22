import { expect, test } from 'vitest';
import {
  IMMUTABLE_ETAG,
  parseClientEtags,
  serializeClientEtags,
} from '../src/lib/utils-isomorphic/etags.js';
import type { Etags } from '../src/lib/utils-isomorphic/etags.js';

test('limits the client etags to a size that fits in a request header', () => {
  const etags: Etags = {
    root: IMMUTABLE_ETAG,
    [`route:/${'long'.repeat(4000)}`]: IMMUTABLE_ETAG,
    'layout:/': 'v1',
  };
  for (let id = 0; id < 1000; id++) {
    etags[`route:/user/${id}`] = IMMUTABLE_ETAG;
  }
  const serialized = serializeClientEtags(etags);
  expect(serialized.length).toBeLessThan(5000);
  expect(parseClientEtags(serialized)).toMatchObject({
    root: IMMUTABLE_ETAG,
    'layout:/': 'v1',
    'route:/user/0': IMMUTABLE_ETAG,
  });
});
