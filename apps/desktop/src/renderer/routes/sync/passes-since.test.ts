import assert from 'node:assert/strict';
import { test } from 'node:test';

import { lastSync, on } from '../../../../states/connectors.ts';
import type { Currency } from '../../../contract/connectors.ts';
import { statusLine } from '../../../main/schemas/lines.ts';
import { store } from '../../feed-store.ts';
import { PassesSince } from './passes-since.ts';

// Slack, loaded by its last sync, with a store that is as current as this.
const slack = (currency: Currency) =>
  on('slack', {
    kind: 'synced',
    loaded: { lastSuccessAt: lastSync, currency },
  });

// Gives the page a line that the CLI prints, as main parses it.
function print(line: unknown): void {
  store.take({ kind: 'line', line: statusLine.parse(line) });
}

test('an app that closes and opens during a sync leaves its connector as not begun, and the page shows it, until a pass of it starts', () => {
  // Arrange
  print({
    type: 'snapshot',
    warehouse: 'reachable',
    connectors: [slack({ kind: 'live' })],
  });
  const closed = slack({
    kind: 'closed',
    at: lastSync,
    app: 'Slack',
    bundle: 'com.tinyspeck.slackmacgap',
  });
  const sync = new AbortController();
  const begun: string[][] = [];
  const shown = () => {
    const feed = store.feed();
    return feed.kind === 'open' && feed.imports.kind === 'reachable'
      ? feed.imports.connectors.get('slack')
      : undefined;
  };
  try {
    new PassesSince(sync.signal, (connectors) => {
      begun.push([...connectors]);
    });

    // Act
    print({ type: 'connector', status: closed });
    print({ type: 'bookmark', read: { kind: 'upstream', connector: 'slack' } });
    const whileClosed = { shown: shown(), begun: [...begun] };
    print({ type: 'connector', status: slack({ kind: 'live' }) });
    print({ type: 'bookmark', read: { kind: 'upstream', connector: 'slack' } });
    const openAgain = [...begun];
    print({ type: 'bookmark', read: { kind: 'pass', connector: 'slack' } });

    // Assert
    assert.deepEqual(whileClosed, { shown: closed, begun: [] });
    assert.deepEqual(openAgain, []);
    assert.deepEqual(begun, [['slack']]);
  } finally {
    sync.abort();
  }
});
