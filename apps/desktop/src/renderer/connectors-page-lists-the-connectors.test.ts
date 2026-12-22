import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { act, createElement } from 'react';
import { runnerImport } from 'vite';

import type { ConnectorStatus } from '../desktop-api.ts';

// React reads whether it runs in a test from this global.
Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

// happy-dom holds one registration per process and React one act scope, so
// this file holds one test, as @zukhruf/ui's component tests do.
test('the page lists each connector that status gives, with its state', async () => {
  // Arrange: React DOM checks for a DOM when it loads, so it loads after the
  // registration. Node cannot load TSX; Vite's module runner loads the page
  // as Vite builds it, and React from node_modules as Node does.
  GlobalRegistrator.register();
  try {
    const { createRoot } = await import('react-dom/client');
    const { module: page } = await runnerImport<
      typeof import('./connectors-page.tsx')
    >(resolve(import.meta.dirname, 'connectors-page.tsx'));
    const root = createRoot(
      document.body.appendChild(document.createElement('div')),
    );

    // Act
    await act(async () =>
      root.render(
        createElement(page.ConnectorsPage, {
          status: async (): Promise<readonly ConnectorStatus[]> => [
            { connector: 'accounts', title: 'Accounts', enabled: false },
            {
              connector: 'notes',
              title: 'Notes',
              enabled: true,
              selection: 'all notes',
              state: 'succeeded',
              completedAt: '2026-12-22T10:00:00.000Z',
              lastSuccessAt: '2026-12-22T10:00:00.000Z',
              currentAsOf: '2026-12-22T10:00:00.000Z',
              error: null,
              streams: [],
            },
          ],
        }),
      ),
    );

    // Assert
    assert.deepEqual(
      Array.from(
        document.querySelectorAll('[role="list"] [role="listitem"]'),
        (item) => item.textContent,
      ),
      ['Accountsdisabled', 'Notessucceeded'],
    );
    await act(async () => root.unmount());
  } finally {
    await GlobalRegistrator.unregister();
  }
});
