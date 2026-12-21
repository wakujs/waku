import type { Etags } from '../../lib/utils-isomorphic/etags.js';
import { collectEtags } from './element-etags.js';

type Elements = Readonly<Record<string | symbol, unknown>>;

type SetElements = (
  updater: (prev: Promise<Elements>) => Promise<Elements>,
) => void;

export type RequestRsc = (
  rscPath: string,
  rscParams: unknown,
  options: {
    type: 'rsc' | 'call';
    fetch: typeof fetch;
    signal?: AbortSignal;
  },
) => Promise<{ elements: Elements; value?: unknown }>;

/**
 * Wraps Root request inputs, the supplied fetch, or decoded elements and values.
 * `options.type` distinguishes RSC fetches from server function calls. Forward the
 * supplied fetch and signal when composing transport. Return the server function value
 * alongside elements; use `unstable_combineElements` to preserve their etags.
 * In an enhancer array, the last entry wraps all earlier entries.
 */
export type RscEnhancer = (requestRsc: RequestRsc) => RequestRsc;

export type FetchRscOptions = {
  signal?: AbortSignal;
  /**
   * Retained elements whose etags are sent, allowing the server to omit them.
   * The returned response does not include omitted entries from this base.
   */
  unstable_base?: Elements;
};

export type FetchRsc = (
  rscPath: string,
  rscParams?: unknown,
  options?: FetchRscOptions,
) => Promise<Elements>;

export type RootStore = {
  setElements: SetElements;
  etags: Etags;
  rscEnhancers: readonly RscEnhancer[];
  fetchRsc: FetchRsc;
};

const mountedRootStores: RootStore[] = [];
// only HMR reloads change this, so it stays 0 in production
let etagGeneration = 0;

export function getDefaultRootStore(): RootStore | undefined {
  return mountedRootStores.at(-1);
}

export function clearRootCachedEtags(): void {
  etagGeneration++;
  mountedRootStores.forEach((store) => {
    store.etags = {};
  });
}

export function publishEtags(store: RootStore, elements: Promise<Elements>) {
  const generation = etagGeneration;
  let target: RootStore | undefined = store;
  void elements.then(
    (resolved) => {
      if (target && generation === etagGeneration) {
        target.etags = collectEtags(resolved);
      }
    },
    () => {},
  );
  return () => {
    if (target) {
      target.etags = {};
      target = undefined;
    }
  };
}

export function registerRootStore(store: RootStore) {
  mountedRootStores.push(store);
  return () => {
    const index = mountedRootStores.lastIndexOf(store);
    if (index !== -1) {
      mountedRootStores.splice(index, 1);
    }
  };
}
