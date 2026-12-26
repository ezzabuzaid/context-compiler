import nx from '@nx/eslint-plugin';
import zukhruf from '@zukhruf/eslint';
import modernNode from '@zukhruf/eslint/modern-node';
import island, { manifest, moduleBoundaries } from '@zukhruf/eslint/nx';
import react from '@zukhruf/eslint/react';
import shadcnStrict from '@zukhruf/eslint/shadcn-strict';
import tailwind from '@zukhruf/eslint/tailwind';
import { defineConfig } from 'eslint/config';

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

// A later block that sets a rule replaces the options an earlier block gave
// it, so a block that adds to no-restricted-imports repeats this pattern.
const legacyAgentImports = {
  group: ['@deepagents/agent', '@deepagents/agent/*'],
  message:
    '@deepagents/agent is legacy. Build with @deepagents/context + the AI SDK directly.',
};

const noTimer =
  'No timer and no polling in the desktop app: state reaches the page by the pushed feed.';

const timerFunctions = [
  'setTimeout',
  'setInterval',
  'setImmediate',
  'requestAnimationFrame',
  'requestIdleCallback',
];

const timerModules = [
  'node:timers',
  'node:timers/promises',
  'timers',
  'timers/promises',
];

// The exports of @zukhruf/async that wait for a time, repeat on one or say how
// long to wait. Its `timeout` stays allowed, as AbortSignal.timeout does: it
// only bounds a wait.
const timedAsyncExports = [
  'Backoff',
  'ChangeWatcher',
  'Period',
  'SlidingWindowRateLimiter',
  'TokenBucketRateLimiter',
  'delay',
  'poll',
];

// The options of a query library that make it poll.
const pollingOption =
  '/^(refetchInterval|refetchIntervalInBackground|pollingInterval)$/';

// What the import, global and property rules cannot see: a polling option, and
// a timer module that is loaded by a call.
const timerSyntax = [
  `ObjectExpression > Property[key.name=${pollingOption}]`,
  `ObjectExpression > Property[key.value=${pollingOption}]`,
  `JSXAttribute[name.name=${pollingOption}]`,
  ...timerModules.flatMap((name) => [
    `ImportExpression[source.value='${name}']`,
    `CallExpression[callee.property.name='getBuiltinModule'][arguments.0.value='${name}']`,
  ]),
].map((selector) => ({ selector, message: noTimer }));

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
          patterns: [legacyAgentImports],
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
  // The desktop app's own code has no timer and does not poll. The stand-in
  // CLI in apps/desktop/states is outside src, so it may use timers.
  {
    files: ['apps/desktop/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...timerFunctions.map((name) => ({ name, message: noTimer })),
      ],
      'no-restricted-properties': [
        'error',
        ...['window', 'globalThis', 'global', 'self'].flatMap((object) =>
          timerFunctions.map((property) => ({
            object,
            property,
            message: noTimer,
          })),
        ),
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            ...timerModules.map((name) => ({ name, message: noTimer })),
            {
              name: '@zukhruf/async',
              importNames: timedAsyncExports,
              message: noTimer,
            },
          ],
          patterns: [legacyAgentImports],
        },
      ],
      'no-restricted-syntax': ['error', ...timerSyntax],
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
        // This replaces the option of the block above, so it repeats it.
        ...timerSyntax,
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
);
