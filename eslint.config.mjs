import nx from '@nx/eslint-plugin';
import zukhruf from '@zukhruf/eslint';
import modernNode from '@zukhruf/eslint/modern-node';
import island, { manifest, moduleBoundaries } from '@zukhruf/eslint/nx';
import react from '@zukhruf/eslint/react';
import shadcnStrict from '@zukhruf/eslint/shadcn-strict';
import tailwind from '@zukhruf/eslint/tailwind';
import nodeTest from 'eslint-node-test';
import regexp from 'eslint-plugin-regexp';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

// Every child process starts through @zukhruf/process, so it ends with its
// parent (process ADR 0004), runs with the environment it is given (ADR 0003)
// and reports its end as a value (ADR 0002). A type import of ChildProcess
// stays allowed.
const childProcessImports = (message) =>
  ['node:child_process', 'child_process'].map((name) => ({
    name,
    allowTypeImports: true,
    message,
  }));

const electronExecPath =
  'In Electron, process.execPath is the app: a child started from it opens the app again, a fork bomb once the RunAsNode fuse is off. Start the CLI with Command of @zukhruf/process.';

// The preset without ban-ts-comment, which zukhruf's base sets with no options.
// ESLint keeps an earlier block's options, so the preset's would stay, and
// lint:overrides reports every option that differs from zukhruf's.
const strictTypeChecked = tseslint.configs.strictTypeChecked.map(
  ({ rules = {}, ...config }) => ({
    ...config,
    rules: Object.fromEntries(
      Object.entries(rules).filter(
        ([name]) => name !== '@typescript-eslint/ban-ts-comment',
      ),
    ),
  }),
);

// The strictest checks hold for every project but these. Ezz said not to work
// on ipay and not to change startup-credits; websets-client is generated. A
// strict project also extends tsconfig.strict.json.
const lenient = [
  'apps/ipay/**',
  'apps/startup-credits/**',
  'packages/websets-client/**',
];
const strictFiles = { files: ['**/*.{ts,tsx}'], ignores: lenient };

export default defineConfig(
  nx.configs['flat/base'],
  nx.configs['flat/typescript'],
  nx.configs['flat/javascript'],
  {
    // Flat config never reads .gitignore, so build output is listed here.
    ignores: [
      '**/dist',
      // cli:app builds the app bundle there.
      'apps/cli/out',
      '**/out-tsc',
      // sdk-it generates it from apps/websets/openapi.ts.
      'packages/websets-client/src',
      // Test data: stand-ins for user connector packages, which need not be
      // private or name a repository.
      'packages/connectors/manifest/src/fixtures',
    ],
  },
  // These presets come before zukhruf's configs, which then set their own
  // options for the rules that both configure.
  {
    ...strictFiles,
    extends: [strictTypeChecked, regexp.configs.recommended],
  },
  {
    plugins: { zukhruf, island, manifest },
    extends: [
      'zukhruf/base',
      'zukhruf/tests',
      'zukhruf/diagnostics',
      'island/recommended',
      'manifest/recommended',
    ],
    // Packages are library code: the host (apps/*) reads its environment and
    // passes values in, and a package reports through the errors it throws
    // and the values it returns, never through console.
    settings: { island: { libraries: ['packages/**/*.{ts,tsx}'] } },
  },
  // Modern Node is for code that runs on Node. apps/startup-credits stays out
  // because the user said: "don't change anything on startupcredit".
  {
    ignores: ['apps/startup-credits/**'],
    plugins: { 'modern-node': modernNode },
    extends: ['modern-node/recommended'],
  },
  {
    files: ['**/*.ts', '**/*.js'],
    rules: {
      '@nx/enforce-module-boundaries': [
        'error',
        moduleBoundaries({
          // The elt packages are npm packages that the workspaces of package.json
          // link from ../elt, not projects of this workspace; Nx gives a file
          // outside the root to the root project of @zukhruf/nx/lint (ADR 0035).
          allow: ['@eltjs/**'],
          // The Calendar connector imports ./google-calendar-attachments with
          // a dynamic import() so gaxios loads only for an import that uses a
          // Google session, and its source statically from the same package.
          // Nx marks the whole project edge lazy once one dynamic import
          // crosses it (@nx/eslint-plugin runtime-lint-utils hasDynamicImport)
          // and then rejects every static import of it. Matched as an
          // unanchored regex, hence the anchors.
          checkDynamicDependenciesExceptions: [
            '^@eltjs/source-apple-calendar(/.*)?$',
          ],
        }),
      ],
    },
  },
  {
    files: ['**/*.{ts,tsx,cts,mts,js,jsx,cjs,mjs}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@deepagents/agent', '@deepagents/agent/*'],
              message:
                '@deepagents/agent is legacy. Build with @deepagents/context + the AI SDK directly.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.{ts,tsx,cts,mts,js,jsx,cjs,mjs}'],
    ignores: [
      // The user said: "don't change anything on startupcredit".
      'apps/startup-credits/**',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: childProcessImports(
            'Start a child process with Command or NodeCommand of @zukhruf/process (process ADR 0001).',
          ),
        },
      ],
    },
  },
  // In Electron's main process, process.execPath is the app, not Node.js.
  // With the RunAsNode fuse off, a child started from it opens the app again,
  // and that copy does the same: text2sql's packaged app fork-bombed this way.
  // NodeCommand runs process.execPath. The main process starts only the CLI,
  // with Command. execPath is banned by its property name, so every route to
  // it is caught: process.execPath, globalThis.process.execPath, a computed
  // ['execPath'] and a destructured { execPath }.
  {
    files: ['apps/desktop/src/main/**/*.ts'],
    ignores: ['apps/desktop/src/main/**/*.test.ts'],
    plugins: { zukhruf },
    extends: ['zukhruf/packaged-app'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            ...childProcessImports(
              'Start the CLI with Command of @zukhruf/process (process ADR 0001).',
            ),
            {
              name: '@zukhruf/process',
              importNames: ['NodeCommand'],
              message: electronExecPath,
            },
            {
              name: 'node:process',
              importNames: ['execPath'],
              message: electronExecPath,
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        ...[
          "MemberExpression[property.name='execPath']",
          "MemberExpression[property.value='execPath']",
          "ObjectPattern > Property[key.name='execPath']",
        ].map((selector) => ({ selector, message: electronExecPath })),
      ],
    },
  },
  {
    files: ['apps/desktop/src/renderer/**/*.{ts,tsx}'],
    plugins: { zukhruf },
    // The strict rules keep a look the kit lacks out of className, and the
    // Tailwind rules keep a class that breaks right-to-left or is deprecated
    // out of the page.
    extends: ['zukhruf/shadcn', react, shadcnStrict, tailwind],
  },
  // After zukhruf's configs, because base turns the first two rules off. An
  // agent silences the compiler with `any` and `!`, and reads a missing value
  // as a false one; each of these rules makes it handle the real type instead.
  {
    ...strictFiles,
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      // An async function without an await keeps a synchronous throw a rejection.
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-confusing-void-expression': [
        'error',
        { ignoreArrowShorthand: true },
      ],
      // An option left out falls back to the rule's own default, which allows
      // it, so the strict preset's refusals are repeated beside allowNumber.
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        {
          allowAny: false,
          allowBoolean: false,
          allowNever: false,
          allowNullish: false,
          allowNumber: true,
          allowRegExp: false,
        },
      ],
      '@typescript-eslint/strict-void-return': 'error',
      '@typescript-eslint/strict-boolean-expressions': [
        'error',
        { allowNullableBoolean: true },
      ],
      '@typescript-eslint/require-array-sort-compare': 'error',
      '@typescript-eslint/prefer-nullish-coalescing': 'error',
      '@typescript-eslint/prefer-optional-chain': 'error',
    },
  },
  // The isolation test in e2e calls eval to prove that the page refuses it.
  {
    files: strictFiles.files,
    ignores: [...lenient, 'apps/desktop/e2e/**'],
    rules: { 'no-eval': 'error' },
  },
  // A test can pass without checking anything, such as one with an assertion in
  // a branch that never runs.
  {
    files: ['**/*.{test,spec}.ts'],
    ignores: lenient,
    extends: [nodeTest.configs.recommended],
    // The repository's tests assert with node:assert, not with t.assert.
    rules: { 'node-test/prefer-test-context-assert': 'off' },
  },
);
