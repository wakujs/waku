import type { UserConfig } from 'vite';

export type { Plugin as VitePlugin } from 'vite';

// HACK I don't know why this works.
declare global {
  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }
}

export interface Config {
  /**
   * The base path for serve HTTP.
   * Defaults to  "/".
   */
  basePath?: string;
  /**
   * The source directory relative to root.
   * Defaults to  "src".
   */
  srcDir?: string;
  /**
   * The dist directory relative to root.
   * This will be the folder to contain the built files.
   * Defaults to  "dist".
   */
  distDir?: string;
  /**
   * The private directory relative to root.
   * This folder will contain files that should be read only on the server.
   * Defaults to  "private".
   */
  privateDir?: string;
  /**
   * Base path for HTTP requests to indicate RSC requests.
   * Defaults to "RSC".
   */
  rscBase?: string;
  /**
   * Adapter module name
   * Defaults to "waku/adapters/node" or other platform-specific adapters based on environment variables.
   */
  unstable_adapter?: string;
  /**
   * Modules that default-export an `Unstable_ServerEnhancer`, applied to the
   * default server entry with the first one outermost. An app with its own
   * `waku.server` file applies enhancers there, and this option has no effect.
   *
   * An entry is a package path, or a file path or glob that starts with `./`,
   * relative to root. Only an entry with `*` or `{` is a glob. A glob's files
   * run in alphabetical order, and an enhancer listed twice runs once, at its
   * first position.
   *
   * Defaults to the `extensions/<name>/server-enhancer` files in `srcDir`. A
   * value replaces that list.
   *
   * @example
   * unstable_serverEnhancers: [
   *   'some-package/server-enhancer',
   *   './src/extensions/*\/server-enhancer.{ts,tsx}',
   * ]
   */
  unstable_serverEnhancers?: string[];
  /**
   * Vite configuration options.
   * See https://vite.dev/guide/api-environment-plugins.html#environment-api-for-plugins
   * for how to configure or enable plugins per environment.
   */
  vite?: UserConfig | undefined;
}

export function defineConfig(config: Config) {
  return config;
}
