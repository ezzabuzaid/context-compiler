import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';

import { TemporaryFiles } from '@zukhruf/fs';
import type { ChangeEvent } from '@zukhruf/sqlite-changefeed';
import { PersistentWriteAheadLog, open } from '@zukhruf/sqlite-open';
import { waitFor } from '@zukhruf/testing/async';

import { followWarehouse } from './follow-warehouse.ts';
import { Warehouse } from './warehouse.ts';

// Each wait ends at the test's limit, well before the target's 300 s.
test(
  'a restart gives the changes made while Ambient was stopped, and no change that it took before',
  { timeout: 30_000 },
  async (t) => {
    await using directory = await new TemporaryFiles().directory('ambient-');
    const imports = join(directory.path, 'Imports');
    const checkpoints = join(directory.path, 'positions');
    // The warehouse as elt writes it: settings.sqlite publishes
    // selected_connectors, and the Mail import is a WAL database.
    await mkdir(imports);
    using settings = open(join(imports, 'settings.sqlite'), {
      journal: new PersistentWriteAheadLog(),
    });
    settings.exec(
      "CREATE TABLE selected_connectors(connector TEXT PRIMARY KEY,database TEXT,connection_error TEXT); INSERT INTO selected_connectors VALUES('mail','mail.sqlite',NULL)",
    );
    using mail = open(join(imports, 'mail.sqlite'));
    mail.exec('CREATE TABLE messages(id INTEGER PRIMARY KEY,body TEXT)');
    const warehouse = new Warehouse(imports);

    async function follow(batches: ChangeEvent[][], work: () => Promise<void>) {
      const stop = new AbortController();
      const following = followWarehouse(
        warehouse,
        checkpoints,
        AbortSignal.any([t.signal, stop.signal]),
        async (source, changes) => {
          assert.equal(source, 'mail');
          batches.push(changes);
        },
      );
      try {
        await work();
      } finally {
        stop.abort();
        await following.catch((error: unknown) => {
          if (error !== stop.signal.reason) throw error;
        });
      }
    }

    const first: ChangeEvent[][] = [];
    await follow(first, async () => {
      // The first pass is a baseline; a write after one polling interval
      // comes after it.
      await setTimeout(1100);
      mail.exec("INSERT INTO messages VALUES(1,'Taken before the restart')");
      await waitFor(() => assert.equal(first.length, 1), { signal: t.signal });
    });
    assert.deepEqual(first, [
      [
        {
          table: 'messages',
          op: 'insert',
          key: { id: 1n },
          after: { id: 1n, body: 'Taken before the restart' },
        },
      ],
    ]);

    mail.exec("INSERT INTO messages VALUES(2,'Written while stopped')");
    const second: ChangeEvent[][] = [];
    await follow(second, () =>
      waitFor(() => assert.equal(second.length, 1), { signal: t.signal }),
    );
    assert.deepEqual(second, [
      [
        {
          table: 'messages',
          op: 'insert',
          key: { id: 2n },
          after: { id: 2n, body: 'Written while stopped' },
        },
      ],
    ]);
  },
);
