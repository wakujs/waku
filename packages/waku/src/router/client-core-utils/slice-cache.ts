import { startTransition } from 'react';
import { unstable_isBuildIdMismatch as isBuildIdMismatch } from 'waku/minimal/client';
import type { useMergeElements_UNSTABLE as useMergeElements } from 'waku/minimal/client';
import { encodeSliceId } from '../isomorphic-utils/router-protocol.js';
import type { FetchRsc } from './caches.js';

type Elements = Readonly<Record<string | symbol, unknown>>;

type SliceRequest = [promise: Promise<Elements>, replace: boolean];

const claimReloadForBuild = (): boolean => {
  const key = 'waku:slice-build-id-mismatch-reload';
  const buildId = import.meta.env?.WAKU_BUILD_ID ?? '';
  try {
    const claimed = sessionStorage.getItem(key) === buildId;
    sessionStorage.setItem(key, buildId);
    return !claimed;
  } catch {
    return true;
  }
};

export function createSliceCache(fetchRsc: FetchRsc) {
  const fetchingSlices = new Map<string, SliceRequest>();
  const registeredLazySlices = new Set<string>();
  return {
    registerLazySlice: (id: string): void => {
      registeredLazySlices.add(id);
    },
    forEachRegisteredLazySlice: (fn: (id: string) => void): void => {
      registeredLazySlices.forEach(fn);
    },
    fetchSlice: (
      id: string,
      mergeElements: ReturnType<typeof useMergeElements>,
      replace = false,
    ): void => {
      let request = fetchingSlices.get(id);
      if (!request || (replace && !request[1])) {
        request = [fetchRsc(encodeSliceId(id)), replace];
        fetchingSlices.set(id, request);
      }
      const current = request;
      current[0]
        .then((result) => {
          if (fetchingSlices.get(id) === current) {
            startTransition(() => {
              void mergeElements(result);
            });
          }
        })
        .catch((e) => {
          if (isBuildIdMismatch(e) && claimReloadForBuild()) {
            window.location.reload();
            return;
          }
          console.error('Failed to fetch slice:', e);
        })
        .finally(() => {
          if (fetchingSlices.get(id) === current) {
            fetchingSlices.delete(id);
          }
        });
    },
    getInFlightSliceCount: (): number => fetchingSlices.size,
  };
}
