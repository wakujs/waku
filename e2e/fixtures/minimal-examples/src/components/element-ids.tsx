'use client';

import { use } from 'react';
import { useElementsPromise_UNSTABLE as useElementsPromise } from 'waku/minimal/client';

export function ElementIds() {
  const elements = use(useElementsPromise());
  return <p data-testid="element-ids">{Object.keys(elements).join(', ')}</p>;
}
