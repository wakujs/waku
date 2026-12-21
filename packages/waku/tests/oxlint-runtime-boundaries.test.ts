import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

type LintCase = { file: string; code: string; rules: unknown };

const cwd = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(cwd);
const oxlint = join(
  dirname(require.resolve('oxlint/package.json')),
  'bin/oxlint',
);
const { default: config } = await import(join(cwd, 'oxlint.config.ts'));

const resolvePlugin = (plugin: string | { name: string; specifier: string }) =>
  typeof plugin === 'string'
    ? require.resolve(plugin)
    : { ...plugin, specifier: require.resolve(plugin.specifier) };

const lint = (cases: LintCase[]) => {
  const tmp = mkdtempSync(join(tmpdir(), 'waku-oxlint-'));
  try {
    let roundCount = 0;
    const roundByFile = new Map<string, number>();
    const paths = cases.map(({ file, code }) => {
      const round = roundByFile.get(file) ?? 0;
      roundByFile.set(file, round + 1);
      const root = join(tmp, String(round));
      if (round === roundCount) {
        roundCount++;
        cpSync(
          join(cwd, 'packages/waku/src'),
          join(root, 'packages/waku/src'),
          { recursive: true },
        );
        writeFileSync(
          join(root, '.oxlintrc.json'),
          JSON.stringify(config, (key, value) => {
            if (key === 'options') {
              return undefined;
            }
            if (key === 'basePath') {
              return root;
            }
            return key === 'jsPlugins' ? value.map(resolvePlugin) : value;
          }),
        );
      }
      const path = join(root, 'packages/waku/src', file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, code);
      return path;
    });
    // Relative paths keep the largest test under Windows' command-line limit.
    const { stdout } = spawnSync(
      process.execPath,
      [oxlint, '--format', 'json', ...paths.map((path) => relative(tmp, path))],
      { cwd: tmp, encoding: 'utf8' },
    );
    const { diagnostics } = JSON.parse(stdout) as {
      diagnostics: { code: string; filename: string }[];
    };
    return cases.map((lintCase, i) => ({
      ...lintCase,
      rules: diagnostics
        .filter(({ filename }) => resolve(tmp, filename) === paths[i])
        .map(({ code }) => code)
        .sort(),
    }));
  } finally {
    rmSync(tmp, { recursive: true });
  }
};

const createImportCase = (
  file: string,
  dependency: string,
  rules: string[],
) => {
  const path = relative(dirname(file), dependency).split(sep).join('/');
  const specifier = path.startsWith('.') ? path : './' + path;
  return {
    file,
    code: `import * as utility from '${specifier}';\nvoid utility;\n`,
    rules,
  };
};

test('client consumers import only client and isomorphic utilities', () => {
  const cases = [
    ...[
      'client.ts',
      'minimal/client.ts',
      'minimal/client-runtime.tsx',
      'minimal/client-utils/root-store.ts',
      'lib/vite-entries/entry.browser.tsx',
    ].flatMap((file) => [
      createImportCase(file, 'lib/utils-isomorphic/log.ts', []),
      createImportCase(file, 'lib/utils-client/initial-rsc.ts', []),
      createImportCase(file, 'lib/utils-server/render.ts', [
        'import-js(no-restricted-paths)',
      ]),
      createImportCase(file, 'lib/utils-build/config.ts', [
        'import-js(no-restricted-paths)',
      ]),
      {
        file,
        code: "import * as fs from 'node:fs';\nvoid fs;\n",
        rules: ['import(no-nodejs-modules)'],
      },
      {
        file,
        code: "void import('fs');\n",
        rules: ['import(no-nodejs-modules)'],
      },
      {
        file,
        code: 'void process;\nvoid Buffer;\n',
        rules: [
          'eslint(no-restricted-globals)',
          'eslint(no-restricted-globals)',
        ],
      },
    ]),
    {
      file: 'minimal/client-runtime.tsx',
      code: "export * from '../lib/utils-server/render.js';\n",
      rules: ['import-js(no-restricted-paths)'],
    },
    {
      file: 'lib/vite-entries/entry.browser.tsx',
      code: "void import('../utils-build/config.js');\n",
      rules: ['import-js(no-restricted-paths)'],
    },
  ];
  expect(lint(cases)).toEqual(cases);
}, 60_000);

test('server consumers import only server and isomorphic utilities', () => {
  const cases = [
    'server.ts',
    'internals.ts',
    'minimal/server.ts',
    'lib/hono/middleware.ts',
    'lib/vite-rsc/handler.ts',
    'lib/vite-rsc/ssr.tsx',
    'lib/vite-entries/entry.server.tsx',
    'lib/vite-entries/entry.ssr.tsx',
  ].flatMap((file) => [
    createImportCase(file, 'lib/utils-isomorphic/log.ts', []),
    createImportCase(file, 'lib/utils-server/render.ts', []),
    createImportCase(file, 'lib/utils-client/initial-rsc.ts', [
      'import-js(no-restricted-paths)',
    ]),
    createImportCase(file, 'lib/utils-build/config.ts', [
      'import-js(no-restricted-paths)',
    ]),
  ]);
  expect(lint(cases)).toEqual(cases);
}, 60_000);

test('CLI and Vite tooling can import build and server utilities', () => {
  const cases = [
    'vite-plugins.ts',
    'lib/vite-rsc/loader.ts',
    'lib/vite-plugins/rsc-devtools.ts',
  ].flatMap((file) => [
    createImportCase(file, 'lib/utils-build/config.ts', []),
    createImportCase(file, 'lib/utils-server/render.ts', []),
  ]);
  expect(lint(cases)).toEqual(cases);
}, 60_000);

test('client runtime consumers cannot import server or tooling entry points', () => {
  const rules = expect.arrayContaining(['eslint-js(no-restricted-syntax)']);
  const cases = [
    'main.ts',
    'client.ts',
    'config.ts',
    'minimal/client.ts',
    'minimal/client-runtime.tsx',
    'minimal/client-utils/root-store.ts',
    'lib/utils-client/initial-rsc.ts',
    'lib/utils-isomorphic/log.ts',
    'lib/vite-entries/entry.browser.tsx',
    'router/client.tsx',
    'router/client-core.ts',
    'router/base-types.ts',
    'router/client-utils/navigation.ts',
    'router/client-core-utils/load.ts',
    'router/isomorphic-utils/router-protocol.ts',
  ].flatMap((file) => [
    ...[
      'waku/server',
      'waku/minimal/server',
      'waku/router/server',
      'waku/internals',
      'waku/adapter-builders',
      'waku/vite-plugins',
      'waku/adapters/node',
    ].flatMap((specifier) => [
      {
        file,
        code: `import * as server from '${specifier}';\nvoid server;\n`,
        rules,
      },
      { file, code: `void import('${specifier}');\n`, rules },
    ]),
    ...[
      'server.ts',
      'minimal/server.ts',
      'router/server.ts',
      'internals.ts',
      'adapter-builders.ts',
      'vite-plugins.ts',
      'adapters/node.ts',
      'main.react-server.ts',
    ].flatMap((dependency) => {
      const path = relative(dirname(file), dependency)
        .split(sep)
        .join('/')
        .replace(/\.ts$/, '.js');
      const specifier = path.startsWith('.') ? path : './' + path;
      return [
        { file, code: `export * from '${specifier}';\n`, rules },
        { file, code: `void import('${specifier}');\n`, rules },
      ];
    }),
  ]);
  expect(lint(cases)).toEqual(cases);
}, 60_000);

test('runtime import syntax cannot bypass the client boundary', () => {
  const file = 'minimal/client-runtime.tsx';
  const cases = [
    ...['waku/adapter-builders', '../adapter-builders.js'].flatMap(
      (specifier) =>
        [
          `import '${specifier}';`,
          `import {} from '${specifier}';`,
          `export { unstable_createServerEntryAdapter } from '${specifier}';`,
          `import { type Unstable_ServerEntry } from '${specifier}';\nexport type Entry = Unstable_ServerEntry;`,
          `export { type Unstable_ServerEntry } from '${specifier}';`,
          `void import(\`${specifier}\`);`,
        ].map((code) => ({
          file,
          code,
          rules: expect.arrayContaining(['eslint-js(no-restricted-syntax)']),
        })),
    ),
    {
      file,
      code: 'for (;;) { break; }\nexport type Node = React.ReactNode;\n',
      rules: [
        'eslint-js(no-restricted-syntax)',
        'eslint-js(no-restricted-syntax)',
      ],
    },
  ];
  expect(lint(cases)).toEqual(cases);
}, 60_000);

test('public client APIs and erased server types remain available', () => {
  const file = 'minimal/client-runtime.tsx';
  const cases = [
    ...[
      'waku/client',
      'waku/minimal/client',
      'waku/config',
      'waku/router',
      '../client.js',
      '../minimal/client.js',
      '../router/base-types.js',
    ].flatMap((specifier) => [
      {
        file,
        code: `import * as client from '${specifier}';\nvoid client;\n`,
        rules: [],
      },
      { file, code: `void import('${specifier}');\n`, rules: [] },
    ]),
    ...['waku/adapter-builders', '../adapter-builders.js'].flatMap(
      (specifier) => [
        {
          file,
          code: `import type { Unstable_ServerEntry } from '${specifier}';\nexport type Entry = Unstable_ServerEntry;\n`,
          rules: [],
        },
        {
          file,
          code: `export type { Unstable_ServerEntry } from '${specifier}';\n`,
          rules: [],
        },
      ],
    ),
  ];
  expect(lint(cases)).toEqual(cases);
}, 60_000);

test('server and adapter consumers retain their public server imports', () => {
  const cases = [
    ...[
      'server.ts',
      'minimal/server.ts',
      'adapters/node.ts',
      'router/define-router.tsx',
    ].flatMap((file) => [
      {
        file,
        code: "import * as server from 'waku/minimal/server';\nvoid server;\n",
        rules: [],
      },
      { file, code: "void import('waku/server');\n", rules: [] },
    ]),
    {
      file: 'adapters/node.ts',
      code: "import * as internals from 'waku/internals';\nvoid internals;\n",
      rules: [],
    },
    {
      file: 'adapters/cloudflare.ts',
      code: "void import('waku/adapter-builders');\n",
      rules: [],
    },
  ];
  expect(lint(cases)).toEqual(cases);
}, 60_000);

test('Router keeps its public API boundary', () => {
  const cases = [
    createImportCase('router/client.tsx', 'lib/utils-isomorphic/log.ts', [
      'import-js(no-restricted-paths)',
    ]),
    {
      file: 'router/client.tsx',
      code: "import * as minimal from 'waku/minimal/client';\nvoid minimal;\n",
      rules: [],
    },
    {
      file: 'router/client.tsx',
      code: "import * as internals from 'waku/internals';\nvoid internals;\n",
      rules: [
        'eslint(no-restricted-imports)',
        'eslint-js(no-restricted-syntax)',
      ],
    },
  ];
  expect(lint(cases)).toEqual(cases);
}, 60_000);

test('defineRouter utilities do not depend on their entry point', () => {
  const file = 'router/define-router-utils/build-handler.tsx';
  const cases = [
    {
      file,
      code: "import type { unstable_defineRouter } from '../define-router.js';\nexport type Options = Parameters<typeof unstable_defineRouter>[0];\n",
      rules: ['import-js(no-restricted-paths)'],
    },
    {
      file,
      code: "import type { unstable_defineRouter } from 'waku/router/server';\nexport type Options = Parameters<typeof unstable_defineRouter>[0];\n",
      rules: ['eslint(no-restricted-imports)'],
    },
    createImportCase(file, 'router/define-router-utils/route-entries.ts', []),
  ];
  expect(lint(cases)).toEqual(cases);
}, 60_000);

test('router implementations use the public API of the layer below', () => {
  const cases = [
    ...[
      'router/create-pages.tsx',
      'router/create-pages-utils/config.ts',
      'router/create-pages-utils/route-resolver.ts',
      'router/create-pages-utils/router.ts',
    ].flatMap((file) => {
      const specifier =
        file === 'router/create-pages.tsx'
          ? './define-router.js'
          : '../define-router.js';
      return [
        {
          file,
          code: `import { defineRouter } from '${specifier}';\nvoid defineRouter;\n`,
          rules: [],
        },
        {
          file,
          code: `import type { defineRouter } from '${specifier}';\nexport type Interceptor = NonNullable<Parameters<typeof defineRouter>[0]['unstable_interceptors']>[number];\n`,
          rules: [],
        },
        {
          file,
          code: `export type { HandlerInterceptor } from '${specifier}';\n`,
          rules: ['eslint(no-restricted-imports)'],
        },
        createImportCase(file, 'router/define-router.tsx', [
          'eslint(no-restricted-imports)',
        ]),
        createImportCase(file, 'router/server.ts', [
          'import-js(no-restricted-paths)',
        ]),
        {
          file,
          code: "import { unstable_defineRouter } from 'waku/router/server';\nvoid unstable_defineRouter;\n",
          rules: ['eslint(no-restricted-imports)'],
        },
        {
          file,
          code: `import type { HandlerInterceptor } from '${specifier}';\nexport type Interceptor = HandlerInterceptor;\n`,
          rules: ['eslint(no-restricted-imports)'],
        },
        {
          file,
          code: `import { createRouterHandlers } from '${specifier}';\nvoid createRouterHandlers;\n`,
          rules: ['eslint(no-restricted-imports)'],
        },
        createImportCase(file, 'router/define-router-utils/element-cache.ts', [
          'import-js(no-restricted-paths)',
        ]),
      ];
    }),
    createImportCase('router/fs-router.ts', 'router/define-router.tsx', [
      'import-js(no-restricted-paths)',
    ]),
    createImportCase(
      'router/fs-router.ts',
      'router/create-pages-utils/router.ts',
      ['import-js(no-restricted-paths)'],
    ),
    {
      file: 'router/fs-router.ts',
      code: "import { createPages } from './create-pages.js';\nvoid createPages;\n",
      rules: [],
    },
    {
      file: 'router/fs-router.ts',
      code: "export type { CreateApi, CreateInterceptor, CreatePage } from './create-pages.js';\n",
      rules: [],
    },
    createImportCase('router/fs-router.ts', 'router/create-pages.tsx', [
      'eslint(no-restricted-imports)',
    ]),
    createImportCase('router/fs-router.ts', 'router/server.ts', [
      'import-js(no-restricted-paths)',
    ]),
    {
      file: 'router/fs-router.ts',
      code: "import { createPages } from 'waku/router/server';\nvoid createPages;\n",
      rules: ['eslint(no-restricted-imports)'],
    },
    {
      file: 'router/fs-router.ts',
      code: "import { unstable_defineRouter } from 'waku/router/server';\nvoid unstable_defineRouter;\n",
      rules: ['eslint(no-restricted-imports)'],
    },
    {
      file: 'router/fs-router.ts',
      code: "import { METHODS } from './create-pages.js';\nvoid METHODS;\n",
      rules: ['eslint(no-restricted-imports)'],
    },
  ];
  expect(lint(cases)).toEqual(cases);
}, 60_000);
