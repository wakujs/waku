import { EXTENSIONS, SRC_EXTENSIONS, SRC_MIDDLEWARE, SRC_PAGES } from '../constants.js';

const getEnhancersCode = (srcDir: string, type: 'client' | 'server', packageModules: string[]) => {
  const exts = EXTENSIONS.map((ext) => ext.slice(1)).join(',');
  const enhancerGlob = `/${srcDir}/${SRC_EXTENSIONS}/*/${type}-enhancer.{${exts}}`;
  return `
${packageModules.map((source, i) => `import enhancer${i} from ${JSON.stringify(source)};`).join('\n')}

const enhancers = [
  ${packageModules.map((_, i) => `enhancer${i},`).join('\n  ')}
  ...Object.values(
    import.meta.glob(${JSON.stringify(enhancerGlob)}, { eager: true, import: 'default' }),
  ),
];
`;
};

export function getManagedServerEntry(srcDir: string, packageModules: string[]) {
  const exts = EXTENSIONS.map((ext) => ext.slice(1)).join(',');
  const globPattern = `/${srcDir}/${SRC_PAGES}/**/*.{${exts}}`;
  const srcDirPrefix = `/${srcDir}/`;
  const middlewareGlob = [
    `/${srcDir}/${SRC_MIDDLEWARE}/*.{${exts}}`,
    `!/${srcDir}/${SRC_MIDDLEWARE}/*.{test,spec}.{${exts}}`,
  ];
  // Strip srcDir prefix from glob keys so fsRouter's default `pagesDir: 'pages'` applies.
  return `
import { fsRouter } from 'waku';
import adapter from 'waku/adapters/default';
${getEnhancersCode(srcDir, 'server', packageModules)}
const modules = Object.fromEntries(
  Object.entries(import.meta.glob(${JSON.stringify(globPattern)})).map(
    ([k, v]) => [k.slice(${srcDirPrefix.length}), v],
  ),
);

const handlers = enhancers.reduceRight(
  (next, enhancer) => enhancer(next),
  fsRouter(modules),
);

export default adapter(handlers, {
  middlewareModules: import.meta.glob(${JSON.stringify(middlewareGlob)}),
});
`;
}

export function getManagedClientEnhancer(srcDir: string, packageModules: string[]) {
  return `${getEnhancersCode(srcDir, 'client', packageModules)}
export default (renderer) =>
  enhancers.reduceRight((next, enhancer) => enhancer(next), renderer);
`;
}

export function getManagedClientEntry() {
  return `
import { StrictMode, createElement } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { unstable_defaultRootOptions as defaultRootOptions } from 'waku/client';
import { Router } from 'waku/router/client';
import clientEnhancer from 'virtual:vite-rsc-waku/client-enhancer';

const renderApp = clientEnhancer(({ rscEnhancers }) =>
  createElement(Router, { unstable_rscEnhancers: rscEnhancers }),
);
const rootElement = createElement(StrictMode, null, renderApp({ rscEnhancers: [] }));

if (globalThis.__WAKU_HYDRATE__) {
  hydrateRoot(document, rootElement, defaultRootOptions);
} else {
  createRoot(document, defaultRootOptions).render(rootElement);
}
`;
}
