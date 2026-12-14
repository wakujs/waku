/// <reference types="vite/client" />
/// <reference types="@vitejs/plugin-rsc/types" />

declare module 'virtual:vite-rsc-waku/server-entry' {
  const default_: import('./types.ts').ServerEntry;
  export default default_;
}

declare module 'virtual:vite-rsc-waku/client-entry' {}

declare module 'virtual:vite-rsc-waku/build-metadata' {
  export const buildMetadata: Map<string, string>;
}

declare module 'virtual:vite-rsc-waku/config' {
  export const config: Omit<Required<import('../config.ts').Config>, 'vite'>;
  export const isBuild: boolean;
}

declare module 'virtual:vite-rsc-waku/html-shell' {
  const default_: string;
  export default default_;
}

declare module 'virtual:vite-rsc-waku/html-transform' {
  const default_: (() => TransformStream<Uint8Array, Uint8Array>) | undefined;
  export default default_;
}

declare module 'virtual:vite-rsc/assets-manifest' {
  const manifest: {
    clientReferenceDeps: Record<string, { js: string[] } | undefined>;
    clientEntryDeps?: { js: string[] };
  };
  export default manifest;
}
