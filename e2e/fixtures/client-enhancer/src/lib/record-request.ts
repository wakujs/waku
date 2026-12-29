import type { Unstable_RscEnhancer as RscEnhancer } from 'waku/minimal/client';

declare global {
  var __RSC_REQUESTS__: string[] | undefined;
}

export const recordRequest =
  (label: string): RscEnhancer =>
  (requestRsc) =>
  (...args) => {
    (globalThis.__RSC_REQUESTS__ ||= []).push(label);
    return requestRsc(...args);
  };
