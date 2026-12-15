'use client';

export type { RscEnhancer as Unstable_RscEnhancer } from './client-utils/root-store.js';

declare global {
  /** Set when Waku's HTML has server-rendered content for `hydrateRoot`. */
  var __WAKU_HYDRATE__: true | undefined;
}

export {
  Root as Root_UNSTABLE,
  Slot as Slot_UNSTABLE,
  Children as Children_UNSTABLE,
  useFetchRsc as useFetchRsc_UNSTABLE,
  useRegisterRscReloadListener as useRegisterRscReloadListener_UNSTABLE,
  useElementsPromise as useElementsPromise_UNSTABLE,
  useMergeElements as useMergeElements_UNSTABLE,
  combineElements as unstable_combineElements,
  formatRscUrl as unstable_formatRscUrl,
  hasRenderCancellationDigest as unstable_hasRenderCancellationDigest,
  isImmutableElement as unstable_isImmutableElement,
  shouldReloadForBuildIdMismatch as unstable_shouldReloadForBuildIdMismatch,
} from './client-runtime.js';
