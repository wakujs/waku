import { EXTENSIONS, SRC_EXTENSIONS, SRC_MIDDLEWARE, SRC_PAGES } from '../constants.js';

export function getManagedServerEntry(srcDir: string, extensions: string[]) {
  const exts = EXTENSIONS.map((ext) => ext.slice(1)).join(',');
  const globPattern = `/${srcDir}/${SRC_PAGES}/**/*.{${exts}}`;
  const srcDirPrefix = `/${srcDir}/`;
  const middlewareGlob = [
    `/${srcDir}/${SRC_MIDDLEWARE}/*.{${exts}}`,
    `!/${srcDir}/${SRC_MIDDLEWARE}/*.{test,spec}.{${exts}}`,
  ];
  const enhancerGlob = `/${srcDir}/${SRC_EXTENSIONS}/*/server-enhancer.{${exts}}`;
  // Strip srcDir prefix from glob keys so fsRouter's default `pagesDir: 'pages'` applies.
  return `
import { fsRouter } from 'waku';
import adapter from 'waku/adapters/default';
${extensions.map((name, i) => `import enhancer${i} from ${JSON.stringify(`${name}/server-enhancer`)};`).join('\n')}

const modules = Object.fromEntries(
  Object.entries(import.meta.glob(${JSON.stringify(globPattern)})).map(
    ([k, v]) => [k.slice(${srcDirPrefix.length}), v],
  ),
);

const enhancers = [
  ${extensions.map((_, i) => `enhancer${i},`).join('\n  ')}
  ...Object.values(
    import.meta.glob(${JSON.stringify(enhancerGlob)}, { eager: true, import: 'default' }),
  ),
];
const handlers = enhancers.reduceRight(
  (next, enhancer) => enhancer(next),
  fsRouter(modules),
);

export default adapter(handlers, {
  middlewareModules: import.meta.glob(${JSON.stringify(middlewareGlob)}),
});
`;
}

export function getManagedClientEntry() {
  return `
import { StrictMode, createElement } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { unstable_defaultRootOptions as defaultRootOptions } from 'waku/client';
import { Router } from 'waku/router/client';

const rootElement = createElement(StrictMode, null, createElement(Router));

if (globalThis.__WAKU_HYDRATE__) {
  hydrateRoot(document, rootElement, defaultRootOptions);
} else {
  createRoot(document, defaultRootOptions).render(rootElement);
}
`;
}
