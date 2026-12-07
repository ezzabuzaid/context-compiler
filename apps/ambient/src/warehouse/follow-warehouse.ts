import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { BackgroundService, ChangeWatcher, delay } from '@zukhruf/async';
import { ConsumerGroup, type Format } from '@zukhruf/checkpoint';
import { SqliteCheckpointStore } from '@zukhruf/checkpoint/sqlite';
import { DataVersion } from '@zukhruf/sqlite-data-version';
import { open } from '@zukhruf/sqlite-open';
import postgres from 'postgres';
import { z } from 'zod';

import type { Warehouse } from './warehouse.ts';

// A stream of a selected connector that loaded since Ambient last looked:
// the reader view in marts that shows it, and when the load ended.
export type StreamNotice = {
  connector: string;
  view: string;
  changedAt: string;
};

// The latest load Ambient saw of each stream of a connector's connections,
// by the JSON of [connection, stream].
const seenFormat: Format<Record<string, string>> = {
  version: 1,
  encode: (seen) => seen,
  decode: (version, json) => {
    if (version !== 1) throw new TypeError(`Unknown version ${version}`);
    return z.record(z.string(), z.string()).parse(json);
  },
};

// Own subscriptions: one poll of the warehouse's stream_status for each
// selected connector, and the selection. A notice is committed once accept
// took it.
export async function followWarehouse(
  warehouse: Warehouse,
  directory: string,
  signal: AbortSignal,
  accept: (notices: StreamNotice[]) => Promise<void>,
): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stopped = new AbortController();
  const lifetime = AbortSignal.any([signal, stopped.signal]);
  const failure = Promise.withResolvers<never>();
  // One poll of each selected connector, by its name.
  const connectors = new Map<string, BackgroundService>();

  async function reconcile() {
    const selected = new Set(warehouse.sources().map(({ name }) => name));
    for (const [connector, worker] of connectors) {
      if (selected.has(connector)) continue;
      connectors.delete(connector);
      await worker[Symbol.asyncDispose]();
    }
    for (const connector of selected) {
      if (connectors.has(connector)) continue;
      const worker = BackgroundService.start(async (watching) => {
        using database = open(join(directory, `${connector}.sqlite`));
        // The checkpoint store only checks its tables; Ambient applies them
        // (#6879). A position is progress, so a changed declaration keeps
        // the rows.
        SqliteCheckpointStore.declaration.apply(database, { rows: 'keep' });
        const context = await new ConsumerGroup(
          'ambient',
          new SqliteCheckpointStore({ database }),
        ).claim({ stream: connector, partition: '0' }, seenFormat);
        // A notice is about a load, not about the loads before Ambient first
        // followed the connector: the first pass is a baseline.
        let seen = context.checkpoint?.position;
        // A poll crosses the tailnet to devbox, so it may take longer than
        // a local read, but a poll that takes many intervals is stuck.
        await using sql = postgres(warehouse.url, {
          max: 1,
          onnotice: () => {},
          connect_timeout: 10,
          connection: { statement_timeout: 10_000 },
        });
        for (;;) {
          // A running attempt has loaded nothing it vouches for yet.
          const loads = await sql<
            {
              connection: string;
              stream: string;
              view: string;
              attempt: string;
              completed_at: Date;
            }[]
          >`
            SELECT connector AS connection, stream, target_table AS view,
              latest_attempt_id::text AS attempt, completed_at
            FROM marts.stream_status
            WHERE split_part(connector, ':', 1) = ${connector}
              AND completed_at IS NOT NULL AND status IN ('succeeded', 'partial')`;
          const key = (load: (typeof loads)[number]) =>
            JSON.stringify([load.connection, load.stream]);
          const newer = loads.filter(
            (load) =>
              seen === undefined ||
              BigInt(load.attempt) > BigInt(seen[key(load)] ?? 0),
          );
          if (seen !== undefined && newer.length > 0)
            await accept(
              newer.map((load) => ({
                connector,
                view: load.view,
                changedAt: load.completed_at.toISOString(),
              })),
            );
          if (seen === undefined || newer.length > 0) {
            seen = {
              ...seen,
              ...Object.fromEntries(
                newer.map((load) => [key(load), load.attempt]),
              ),
            };
            await context.commit(seen);
          }
          await delay(1000, { clock: globalThis, signal: watching });
        }
      });
      void worker.ended.catch(failure.reject);
      connectors.set(connector, worker);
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
      ...Array.from(connectors.values(), (worker) =>
        worker[Symbol.asyncDispose](),
      ),
    ]);
  }
}
