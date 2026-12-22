import playwright from 'eslint-plugin-playwright';
import { defineConfig } from 'oxlint';

const basePath = import.meta.dirname;

const clientModules = [
  'packages/waku/src/main.ts',
  'packages/waku/src/client.ts',
  'packages/waku/src/config.ts',
  'packages/waku/src/minimal/client.ts',
  'packages/waku/src/minimal/client-runtime.tsx',
  'packages/waku/src/minimal/client-utils',
  'packages/waku/src/lib/utils-client',
  'packages/waku/src/lib/vite-entries/entry.browser.tsx',
  'packages/waku/src/router/client.tsx',
  'packages/waku/src/router/client-core.ts',
  'packages/waku/src/router/base-types.ts',
  'packages/waku/src/router/client-utils',
  'packages/waku/src/router/client-core-utils',
  'packages/waku/src/router/isomorphic-utils',
];

const clientFiles = [
  ...clientModules.map((path) =>
    path.endsWith('.ts') || path.endsWith('.tsx')
      ? path
      : `${path}/**/*.{ts,tsx}`,
  ),
  'packages/waku/src/lib/utils-isomorphic/**/*.{ts,tsx}',
];

const serverEntryImportPatterns = [
  '^waku/(?:server|minimal/server|router/server|internals|adapter-builders|vite-plugins|adapters/[^?#]+)(?:[?#].*)?$',
  String.raw`^\..*/(?:server|internals|adapter-builders|vite-plugins|main\.react-server)(?:\.[jt]sx?)?(?:[?#].*)?$`,
  String.raw`^\..*/adapters/`,
];

const restrictedSyntax = [
  {
    selector: 'ForStatement:not([init]):not([test]):not([update])',
    message: 'Use while (true) instead of for (;;).',
  },
  {
    selector: "TSQualifiedName[left.name='React']",
    message: 'Import React types directly instead of using React.* namespace',
  },
];

const serverModules = [
  'packages/waku/src/server.ts',
  'packages/waku/src/internals.ts',
  'packages/waku/src/minimal/server.ts',
  'packages/waku/src/lib/hono',
  'packages/waku/src/lib/utils-server',
  'packages/waku/src/lib/vite-entries/entry.server.tsx',
  'packages/waku/src/lib/vite-entries/entry.ssr.tsx',
  'packages/waku/src/lib/vite-rsc/handler.ts',
  'packages/waku/src/lib/vite-rsc/ssr.tsx',
];

const routerImportRestrictions = {
  patterns: [
    {
      group: [
        'waku',
        'waku/**',
        '!waku/client',
        '!waku/server',
        '!waku/minimal/client',
        '!waku/minimal/server',
      ],
      message:
        'Router depends only on public Minimal, client, and server APIs.',
    },
  ],
};

export default defineConfig({
  plugins: ['eslint', 'typescript', 'unicorn', 'import', 'react'],
  jsPlugins: [
    { name: 'eslint-js', specifier: 'oxlint-plugin-eslint' },
    { name: 'import-js', specifier: 'eslint-plugin-import' },
  ],
  categories: { correctness: 'off' },
  options: { typeAware: true },
  ignorePatterns: [
    '**/dist/',
    '**/.cache/',
    '**/.vercel/',
    '**/pages.gen.ts',
    'packages/create-waku/templates/',
  ],
  settings: {
    'import/resolver': { typescript: true },
  },
  rules: {
    'constructor-super': 'error',
    'for-direction': 'error',
    'getter-return': 'error',
    'no-async-promise-executor': 'error',
    'no-case-declarations': 'error',
    'no-class-assign': 'error',
    'no-compare-neg-zero': 'error',
    'no-cond-assign': 'error',
    'no-const-assign': 'error',
    'no-constant-binary-expression': 'error',
    'no-constant-condition': 'error',
    'no-control-regex': 'error',
    'no-debugger': 'error',
    'no-delete-var': 'error',
    'no-dupe-class-members': 'error',
    'no-dupe-else-if': 'error',
    'no-dupe-keys': 'error',
    'no-duplicate-case': 'error',
    'no-empty': 'error',
    'no-empty-character-class': 'error',
    'no-empty-pattern': 'error',
    'no-empty-static-block': 'error',
    'no-ex-assign': 'error',
    'no-extra-boolean-cast': 'error',
    'no-fallthrough': 'error',
    'no-func-assign': 'error',
    'no-global-assign': 'error',
    'no-import-assign': 'error',
    'no-invalid-regexp': 'error',
    'no-irregular-whitespace': 'error',
    'no-loss-of-precision': 'error',
    'no-misleading-character-class': 'error',
    'no-new-native-nonconstructor': 'error',
    'no-nonoctal-decimal-escape': 'error',
    'no-obj-calls': 'error',
    'no-prototype-builtins': 'error',
    'no-redeclare': 'error',
    'no-regex-spaces': 'error',
    'no-self-assign': 'error',
    'no-setter-return': 'error',
    'no-shadow-restricted-names': 'error',
    'no-sparse-arrays': 'error',
    'no-this-before-super': 'error',
    'no-unexpected-multiline': 'error',
    'no-unreachable': 'error',
    'no-unsafe-finally': 'error',
    'no-unsafe-negation': 'error',
    'no-unsafe-optional-chaining': 'error',
    'no-unused-labels': 'error',
    'no-unused-private-class-members': 'error',
    'no-unused-vars': 'error',
    'no-useless-backreference': 'error',
    'no-useless-catch': 'error',
    'no-useless-escape': 'error',
    'no-with': 'error',
    'require-yield': 'error',
    'use-isnan': 'error',
    'valid-typeof': 'error',
    'no-array-constructor': 'error',
    'no-unused-expressions': 'error',
    'import/namespace': 'error',
    'import/default': 'error',
    'import/no-named-as-default': 'warn',
    'import/no-named-as-default-member': 'warn',
    'import/no-duplicates': 'warn',
    'react/display-name': 'error',
    'react/jsx-key': 'error',
    'react/jsx-no-comment-textnodes': 'error',
    'react/jsx-no-duplicate-props': 'error',
    'react/jsx-no-target-blank': 'error',
    'react/jsx-no-undef': 'error',
    'react/no-children-prop': 'error',
    'react/no-danger-with-children': 'error',
    'react/no-direct-mutation-state': 'error',
    'react/no-find-dom-node': 'error',
    'react/no-is-mounted': 'error',
    'react/no-render-return-value': 'error',
    'react/no-string-refs': 'error',
    'react/no-unescaped-entities': 'error',
    'react/no-unknown-property': 'error',
    'react/require-render-return': 'error',
    'react/rules-of-hooks': 'error',
    'react/exhaustive-deps': 'warn',
    'react/static-components': 'error',
    'react/use-memo': 'error',
    'react/preserve-manual-memoization': 'error',
    'react/incompatible-library': 'warn',
    'react/immutability': 'error',
    'react/globals': 'error',
    'react/refs': 'error',
    'react/set-state-in-effect': 'error',
    'react/error-boundaries': 'error',
    'react/purity': 'error',
    'react/set-state-in-render': 'error',
    'react/unsupported-syntax': 'warn',
    'typescript/ban-ts-comment': 'error',
    'typescript/no-duplicate-enum-values': 'error',
    'typescript/no-empty-object-type': 'error',
    'typescript/no-explicit-any': 'error',
    'typescript/no-extra-non-null-assertion': 'error',
    'typescript/no-misused-new': 'error',
    'typescript/no-namespace': 'error',
    'typescript/no-non-null-asserted-optional-chain': 'error',
    'typescript/no-require-imports': 'error',
    'typescript/no-this-alias': 'error',
    'typescript/no-unnecessary-type-constraint': 'error',
    'typescript/no-unsafe-declaration-merging': 'error',
    'typescript/no-unsafe-function-type': 'error',
    'typescript/no-wrapper-object-types': 'error',
    'typescript/prefer-as-const': 'error',
    'typescript/prefer-namespace-keyword': 'error',
    'typescript/triple-slash-reference': 'error',
  },
  overrides: [
    {
      files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
      rules: {
        'constructor-super': 'off',
        'getter-return': 'off',
        'no-class-assign': 'off',
        'no-const-assign': 'off',
        'no-dupe-class-members': 'off',
        'no-dupe-keys': 'off',
        'no-func-assign': 'off',
        'no-import-assign': 'off',
        'no-new-native-nonconstructor': 'off',
        'no-obj-calls': 'off',
        'no-redeclare': 'off',
        'no-setter-return': 'off',
        'no-this-before-super': 'off',
        'no-unreachable': 'off',
        'no-unsafe-negation': 'off',
        'no-var': 'error',
        'no-with': 'off',
        'prefer-const': 'error',
        'prefer-rest-params': 'error',
        'prefer-spread': 'error',
      },
    },
    {
      files: ['**/*.{js,jsx,mjs,cjs}'],
      env: { browser: true },
      rules: {
        'no-undef': 'error',
        'import/named': 'error',
        'import-js/no-unresolved': 'error',
      },
    },
    {
      files: ['**/*.{ts,tsx,js,jsx}'],
      rules: {
        'typescript/no-floating-promises': 'error',
        'typescript/no-explicit-any': 'off',
        'typescript/no-empty-object-type': 'off',
        'no-unused-vars': [
          'error',
          { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
        ],
        curly: ['error', 'all'],
        eqeqeq: ['error', 'always'],
        'sort-imports': ['error', { ignoreDeclarationSort: true }],
        'unicorn/prefer-string-slice': 'error',
        'eslint-js/no-restricted-syntax': ['error', ...restrictedSyntax],
      },
    },
    {
      files: ['e2e/**'],
      jsPlugins: ['eslint-plugin-playwright'],
      rules: {
        ...playwright.configs['flat/recommended'].rules,
        'playwright/expect-expect': [
          'warn',
          { assertFunctionNames: ['expect', 'waitForSelectorText'] },
        ],
      },
    },
    {
      files: ['packages/waku/src/**/*.{ts,tsx}'],
      rules: {
        'import-js/no-restricted-paths': [
          'error',
          {
            basePath,
            zones: [
              {
                target: [
                  ...clientModules,
                  ...serverModules,
                  './packages/waku/src/lib/utils-isomorphic',
                ],
                from: './packages/waku/src/lib/utils-build',
                message: 'Build utilities must stay out of runtime utilities.',
              },
              {
                target: [
                  ...clientModules,
                  './packages/waku/src/lib/utils-isomorphic',
                ],
                from: './packages/waku/src/lib/utils-server',
                message:
                  'Client and isomorphic utilities must not depend on server utilities.',
              },
              {
                target: [
                  ...serverModules,
                  './packages/waku/src/lib/utils-build',
                  './packages/waku/src/lib/utils-isomorphic',
                ],
                from: './packages/waku/src/lib/utils-client',
                message: 'Browser runtime utilities must stay on the client.',
              },
            ],
          },
        ],
      },
    },
    {
      files: clientFiles,
      rules: {
        'import/no-nodejs-modules': 'error',
        'no-restricted-globals': ['error', 'Buffer', 'process'],
        'eslint-js/no-restricted-syntax': [
          'error',
          ...restrictedSyntax,
          ...serverEntryImportPatterns.map((pattern) => {
            const regex = new RegExp(pattern).source;
            return {
              selector: [
                `:matches(ImportDeclaration[importKind!=type], ExportNamedDeclaration[exportKind!=type], ExportAllDeclaration[exportKind!=type], ImportExpression)[source.value=/${regex}/]`,
                `ImportExpression > TemplateLiteral[expressions.length=0] > TemplateElement[value.cooked=/${regex}/]`,
              ].join(', '),
              message:
                'Client and isomorphic modules must not load server or tooling entry points.',
            };
          }),
        ],
      },
    },
    {
      files: ['packages/waku/src/router/**/*.{ts,tsx}'],
      rules: {
        'import-js/no-restricted-paths': [
          'error',
          {
            basePath,
            zones: [
              {
                target: './packages/waku/src/router',
                from: './packages/waku/src',
                except: ['./router'],
                message:
                  'Use a public Waku entry point or a Router-local module.',
              },
              {
                target: './packages/waku/src/router',
                from: './packages/waku/src/router/server.ts',
                message:
                  'Router implementations must not depend on their server entry point.',
              },
              {
                target: './packages/waku/src/router/define-router-utils',
                from: './packages/waku/src/router/define-router.tsx',
                message:
                  'defineRouter utilities must not depend on their entry point.',
              },
              {
                target: [
                  './packages/waku/src/router/create-pages.tsx',
                  './packages/waku/src/router/create-pages-utils',
                ],
                from: ['./packages/waku/src/router/define-router-utils'],
                message: 'createPages must use the public defineRouter API.',
              },
              {
                target: './packages/waku/src/router/fs-router.ts',
                from: [
                  './packages/waku/src/router/create-pages-utils',
                  './packages/waku/src/router/define-router-utils',
                  './packages/waku/src/router/define-router.tsx',
                ],
                message: 'fsRouter must use the public createPages API.',
              },
            ],
          },
        ],
        'no-restricted-imports': ['error', routerImportRestrictions],
      },
    },
    {
      files: [
        'packages/waku/src/router/create-pages.tsx',
        'packages/waku/src/router/create-pages-utils/**/*.{ts,tsx}',
      ],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              ...routerImportRestrictions.patterns,
              {
                regex: '(^|/)define-router\\.(?:js|tsx)$',
                allowImportNames: ['defineRouter'],
                message: 'Use the public defineRouter API.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['packages/waku/src/router/fs-router.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              ...routerImportRestrictions.patterns,
              {
                regex: '(^|/)create-pages\\.(?:js|tsx)$',
                allowImportNames: [
                  'createPages',
                  'CreateApi',
                  'CreateInterceptor',
                  'CreatePage',
                  'CreateLayout',
                  'CreateRoot',
                  'CreateSlice',
                ],
                message: 'Use the public createPages API.',
              },
            ],
          },
        ],
      },
    },
  ],
});
