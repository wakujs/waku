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
   * Names of extension packages. Each one exports a `client-enhancer` module, a
   * `server-enhancer` module, or both, such as `some-package/client-enhancer`.
   * They default-export an `Unstable_ClientEnhancer` or `Unstable_ServerEnhancer`.
   * Waku applies them to the default entries in this order, the first one
   * outermost, and then the app's `extensions/<name>/client-enhancer` and
   * `extensions/<name>/server-enhancer` files in `srcDir` inside them.
   *
   * An app with its own `waku.client` or `waku.server` file applies enhancers
   * there. List the packages it uses here too, so that Vite processes them in
   * development as in a build.
   */
  unstable_extensions?: string[];
  /**
   * Vite configuration options.
   * See https://vite.dev/guide/api-environment-plugins.html#environment-api-for-plugins
   * for how to configure or enable plugins per environment.
   *
   * `root` must be inside the directory where Waku runs. `srcDir`, `distDir`,
   * `privateDir`, `public` and `index.html` are in it. The `waku.config` and `.env`
   * files and the `package.json` with the app's dependencies stay in the directory
   * where Waku runs. File paths in server code start there too:
   * `./app/private/data.json` with `root: 'app'`.
   */
  vite?: UserConfig | undefined;
}

export function defineConfig(config: Config) {
  return config;
}
