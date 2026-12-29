import type { Config } from '../../config.js';
import { EXTENSIONS, SRC_EXTENSIONS } from '../constants.js';

const getDefaultAdapter = () =>
  process.env.VERCEL
    ? 'waku/adapters/vercel'
    : process.env.NETLIFY
      ? 'waku/adapters/netlify'
      : process.env.CLOUDFLARE || process.env.WORKERS_CI
        ? 'waku/adapters/cloudflare'
        : 'waku/adapters/node';

/**
 * Applies Waku defaults, including environment-based adapter selection.
 * Throws if `basePath` does not end with `/`.
 */
export function resolveConfig(config: Config | undefined): Required<Config> {
  const srcDir = config?.srcDir ?? 'src';
  const resolvedConfig: Required<Config> = {
    basePath: '/',
    srcDir,
    distDir: 'dist',
    privateDir: 'private',
    rscBase: 'RSC',
    unstable_adapter: getDefaultAdapter(),
    unstable_serverEnhancers: [
      `./${srcDir}/${SRC_EXTENSIONS}/*/server-enhancer.{${EXTENSIONS.map((ext) => ext.slice(1)).join(',')}}`,
    ],
    vite: undefined,
    ...config,
  };

  // ensure trailing slash
  if (!resolvedConfig.basePath.endsWith('/')) {
    throw new Error('basePath must end with /');
  }

  return resolvedConfig;
}
