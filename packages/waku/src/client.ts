import type { ReactNode } from 'react';
import { hasRenderCancellationDigest } from './lib/utils-isomorphic/render-cancellation.js';
import type { Unstable_RscEnhancer } from './minimal/client.js';

// Experimental, the name and the behavior might change.
export function unstable_allowServer<T>(x: T) {
  return x;
}

// Unsure if this is going to be a public API in the future.
export const unstable_defaultRootOptions = {
  onCaughtError(error: unknown) {
    if (
      hasRenderCancellationDigest(error) ||
      (error instanceof Error && error.cause instanceof Response && error.cause.status === 404)
    ) {
      return;
    }
    console.error(error);
  },
};

/**
 * Returns the client app. `rscEnhancers` go to the Router, where the last entry
 * is the outermost. Waku calls it outside React, so it can't use hooks.
 */
export type Unstable_ClientRenderer = (options: {
  rscEnhancers: readonly Unstable_RscEnhancer[];
}) => ReactNode;

/**
 * Takes the renderer of the client app and returns a new one, to add providers
 * around the app, RSC enhancers, or both.
 *
 * Waku applies the default export of `<package>/client-enhancer` for each package
 * in the `unstable_extensions` config option, and then of each
 * `extensions/<name>/client-enhancer` file in `srcDir`. The first one is the
 * outermost. An app with its own `waku.client` file composes its app there.
 *
 * Waku calls an enhancer once in the browser, and once for each HTML render on
 * the server. Create state inside the enhancer, because requests share the
 * module on the server. Call `next` outside components, and pass its result to
 * them as `children`, because the Router needs a stable `rscEnhancers` array.
 *
 * @example
 * const jotaiEnhancer: Unstable_ClientEnhancer = (next) => {
 *   const jotai = createJotaiIntegration();
 *   return (options) => (
 *     <jotai.Provider>
 *       {next({
 *         ...options,
 *         rscEnhancers: [jotai.rscEnhancer, ...options.rscEnhancers],
 *       })}
 *     </jotai.Provider>
 *   );
 * };
 */
export type Unstable_ClientEnhancer = (next: Unstable_ClientRenderer) => Unstable_ClientRenderer;
