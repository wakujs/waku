import type { Plugin } from 'vite';
import { SRC_CLIENT_ENTRY, SRC_SERVER_ENTRY } from '../constants.js';
import {
  getManagedClientEnhancer,
  getManagedClientEntry,
  getManagedServerEntry,
} from '../utils-build/managed.js';

type Resolve = (source: string) => Promise<unknown>;

// `resolve` throws for a subpath that is missing from the `exports` of a package.
const canResolve = (source: string, resolve: Resolve) => resolve(source).then(Boolean, () => false);

export function appEntriesPlugin({
  srcDir,
  unstable_extensions: extensions,
}: {
  srcDir: string;
  unstable_extensions: string[];
}): Plugin {
  const findPackageModules = async (type: 'client' | 'server', resolve: Resolve) => {
    const sources = extensions.map((name) => `${name}/${type}-enhancer`);
    const found = await Promise.all(sources.map((source) => canResolve(source, resolve)));
    return sources.filter((_, i) => found[i]);
  };

  return {
    name: 'waku:vite-plugins:app-entries',
    // resolve user entries and fallbacks to "managed mode" if not found.
    async resolveId(source, _importer, options) {
      if (
        source === 'virtual:vite-rsc-waku/server-entry' ||
        source === 'virtual:vite-rsc-waku/client-enhancer'
      ) {
        return '\0' + source;
      }
      if (source === 'virtual:vite-rsc-waku/server-entry-inner') {
        const resolved = await this.resolve(`/${srcDir}/${SRC_SERVER_ENTRY}`, undefined, options);
        return resolved ? resolved : '\0' + source;
      }
      if (source === 'virtual:vite-rsc-waku/client-entry') {
        const resolved = await this.resolve(`/${srcDir}/${SRC_CLIENT_ENTRY}`, undefined, options);
        return resolved ? resolved : '\0' + source;
      }
    },
    async load(id) {
      const resolve: Resolve = (source) => this.resolve(source);
      if (id === '\0virtual:vite-rsc-waku/server-entry') {
        for (const name of extensions) {
          const [hasClient, hasServer] = await Promise.all([
            canResolve(`${name}/client-enhancer`, resolve),
            canResolve(`${name}/server-enhancer`, resolve),
          ]);
          if (!hasClient && !hasServer) {
            this.error(`"${name}" has no "client-enhancer" or "server-enhancer" module.`);
          }
        }
        return `\
export { default } from 'virtual:vite-rsc-waku/server-entry-inner';
if (import.meta.hot) {
  import.meta.hot.accept()
}
`;
      }
      if (id === '\0virtual:vite-rsc-waku/server-entry-inner') {
        return getManagedServerEntry(srcDir, await findPackageModules('server', resolve));
      }
      if (id === '\0virtual:vite-rsc-waku/client-entry') {
        return getManagedClientEntry();
      }
      if (id === '\0virtual:vite-rsc-waku/client-enhancer') {
        const clientEntry = await resolve(`/${srcDir}/${SRC_CLIENT_ENTRY}`);
        return clientEntry
          ? 'export default (renderer) => renderer;'
          : getManagedClientEnhancer(srcDir, await findPackageModules('client', resolve));
      }
    },
  };
}
