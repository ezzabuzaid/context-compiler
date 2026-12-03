import { hash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { BackgroundService, ChangeWatcher } from '@zukhruf/async';
import { ConsumerGroup } from '@zukhruf/checkpoint';
import { SqliteCheckpointStore } from '@zukhruf/checkpoint/sqlite';
import {
  Baseline,
  type ChangeEvent,
  Changefeed,
} from '@zukhruf/sqlite-changefeed';
import { DataVersion } from '@zukhruf/sqlite-data-version';
import { open } from '@zukhruf/sqlite-open';

import { isReserved } from '@eltjs/elt-sqlite';

import type { Warehouse } from './warehouse.ts';

// Own subscriptions, not change detection: the native feed owns snapshots,
// polling and the checkpoint; a batch is committed once accept took it.
export async function followWarehouse(
  warehouse: Warehouse,
  directory: string,
  signal: AbortSignal,
  accept: (source: string, changes: ChangeEvent[]) => Promise<void>,
): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stopped = new AbortController();
  const lifetime = AbortSignal.any([signal, stopped.signal]);
  const failure = Promise.withResolvers<never>();
  // One watch of each selected source's changefeed, by its key.
  const sources = new Map<string, BackgroundService>();

  async function reconcile() {
    const selected = new Map(
      warehouse
        .sources()
        .map((source) => [
          JSON.stringify([source.name, source.database]),
          source,
        ]),
    );
    for (const [key, worker] of sources) {
      if (selected.has(key)) continue;
      sources.delete(key);
      await worker[Symbol.asyncDispose]();
    }
    for (const [key, source] of selected) {
      if (sources.has(key)) continue;
      const checkpoints = join(directory, `${hash('sha256', key)}.sqlite`);
      const worker = BackgroundService.start(async (watching) => {
        using database = open(checkpoints);
        // The checkpoint store only checks its tables; Ambient applies them
        // (#6879). A position is progress, so a changed declaration keeps
        // the rows.
        SqliteCheckpointStore.declaration.apply(database, { rows: 'keep' });
        // A notice is about a change, not about the rows that were there
        // before Ambient first ran: the first pass is a baseline.
        using feed = new Changefeed(source.database, {
          checkpoints: new ConsumerGroup(
            'ambient',
            new SqliteCheckpointStore({ database }),
          ),
          stream: source.name,
          start: new Baseline(),
        });
        for await (const batch of feed.watch({
          interval: 1000,
          signal: watching,
          clock: globalThis,
        })) {
          // elt's own tables (sync history, coverage, descriptions, file
          // chunks) record the pipeline, not the user's data.
          const data = batch.filter((change) => !isReserved(change.table));
          if (data.length > 0) await accept(source.name, data);
          await feed.commit();
        }
      });
      void worker.ended.catch(failure.reject);
      sources.set(key, worker);
    }
  }

  const settings = (async () => {
    // Selection needs a fresh view, not a historical row stream or position.
    using version = new DataVersion(warehouse.settingsPath);
    // The read is local, so a check that takes the whole interval is stuck.
    const watcher = new ChangeWatcher([version], {
      interval: 1000,
      timeout: 1000,
      clock: globalThis,
    });
    for await (const outcomes of watcher.watch(lifetime))
      for (const outcome of outcomes.values()) {
        if (outcome.state === 'failed') throw outcome.error;
        if (outcome.state === 'changed') await reconcile();
      }
  })();
  try {
    await Promise.race([settings, failure.promise]);
  } finally {
    stopped.abort();
    await Promise.allSettled([
      settings,
      ...Array.from(sources.values(), (worker) =>
        worker[Symbol.asyncDispose](),
      ),
    ]);
  }
}
