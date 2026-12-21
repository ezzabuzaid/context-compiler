import nx from '@nx/eslint-plugin';
import zukhruf from '@zukhruf/eslint';
import modernNode from '@zukhruf/eslint/modern-node';
import island, { manifest, moduleBoundaries } from '@zukhruf/eslint/nx';
import { defineConfig } from 'eslint/config';

export default defineConfig(
  nx.configs['flat/base'],
  nx.configs['flat/typescript'],
  nx.configs['flat/javascript'],
  {
    // Flat config never reads .gitignore, so build output is listed here.
    ignores: [
      '**/dist',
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
  // Every child process starts through @zukhruf/process, so it ends with its
  // parent (process ADR 0004), runs with the environment it is given (ADR
  // 0003) and reports its end as a value (ADR 0002). A type import of
  // ChildProcess stays allowed.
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
          paths: ['node:child_process', 'child_process'].map((name) => ({
            name,
            allowTypeImports: true,
            message:
              'Start a child process with Command or NodeCommand of @zukhruf/process (process ADR 0001).',
          })),
        },
      ],
    },
  },
);
