import assert from 'node:assert/strict';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { setTimeout } from 'node:timers/promises';

import { TemporaryFiles } from '@zukhruf/fs';
import { waitFor } from '@zukhruf/testing/async';
import { Postgres } from '@zukhruf/testing/postgres';
import postgres from 'postgres';

import {
  Catalog,
  Connection,
  Copy,
  Gauge,
  Pipeline,
  Source,
  type SourceMessage,
  Stream,
} from '@eltjs/elt';
import {
  PostgresDestination,
  PostgresSyncHistory,
  postgresSession,
  warehouse as warehouseDeclaration,
} from '@eltjs/elt-postgresql';
import { Settings } from '@workspace/settings';

import { type StreamNotice, followWarehouse } from './follow-warehouse.ts';
import { Warehouse } from './warehouse.ts';

// The warehouses of these tests, each a database cloned from a template where
// elt-postgresql's warehouse declaration is applied, as the CLI applies it at
// start. A copy of the template of the connector's import test
// (packages/connectors/connector/src/connector-import.test.ts): the repo keeps
// no shared test module.
const warehouses = new Postgres({ environment: process.env }).template({
  key: warehouseDeclaration.statements.join(';\n'),
  build: async ({ connectionString }) => {
    await using sql = postgres(connectionString, {
      max: 1,
      onnotice: () => {},
    });
    await warehouseDeclaration.apply(postgresSession(sql), { rows: 'replace' });
  },
});

// A store that the first check of a watch reads as changed, and that never
// changes after it.
class Unchanging extends Gauge {
  protected async read() {
    return 0;
  }
}

// An app whose store lists one note, read in full by each pass.
class NotesSource extends Source {
  readonly identity = 'notes-app';
  protected readonly catalog = new Catalog([
    new Stream({
      name: 'items',
      jsonSchema: {
        type: 'object',
        description: 'One note.',
        properties: { id: { type: 'string', description: 'The note.' } },
        required: ['id'],
      },
      primaryKey: ['id'],
      supportedSyncModes: ['incremental'],
      sourceDefinedCursor: true,
    }),
  ]);

  override coverage() {
    return { description: 'Every note.', selection: {} };
  }

  override async currentAsOf() {
    return null;
  }

  protected override async open() {
    return new AsyncDisposableStack();
  }

  override changeSignals(streams: readonly Stream[]) {
    return [
      { gauge: new Unchanging(), streams, interval: 1000, timeout: 1000 },
    ];
  }

  protected override async *extract(): AsyncGenerator<SourceMessage> {
    yield { stream: 'items', data: { id: 'n1' } };
    yield { type: 'STATE', stream: 'items', state: null };
  }
}

// One pass of connector's import into the warehouse at url, as Context
// Compiler loads it: the connection <connector>:<source identity> and the
// reader view <connector>_items. Gives when the pass ended, by stream_status.
async function load(url: string, connector: string): Promise<string> {
  const source = new NotesSource();
  const destination = new PostgresDestination({ url });
  const name = `${connector}:${source.identity}`;
  const { streams } = await source.discover();
  await new Pipeline({
    clock: globalThis,
    history: new PostgresSyncHistory({ url }),
    connections: [
      new Connection({
        name,
        source,
        destination,
        steps: streams.map(
          (stream) =>
            new Copy(stream, destination.table(`${connector}_items`), {
              id: `${name}:${stream.name}`,
              syncMode: 'incremental',
              destinationSyncMode: 'append_dedup',
            }),
        ),
      }),
    ],
  }).run();
  await using sql = postgres(url, { max: 1, onnotice: () => {} });
  const [{ completed_at }] = await sql<[{ completed_at: Date }]>`
    SELECT completed_at FROM marts.stream_status WHERE connector = ${name}`;
  return completed_at.toISOString();
}

// What these tests' connectors can be narrowed by: nothing, as they select
// all of each.
const options = {
  facts: () => ({ narrowsBy: () => false, datedBy: null }),
};

// The settings folder of Context Compiler, made as the CLI makes it at start,
// selecting each connector that selected names.
function settings(folder: string, selected: string[]): Settings {
  {
    using database = Settings.open(folder);
    Settings.declaration.apply(database, { rows: 'keep' });
  }
  const store = new Settings(folder);
  store.select(
    selected.map((connector) => ({
      connector,
      scope: {},
      includeAttachments: false,
    })),
    options,
  );
  return store;
}

// Follows warehouse with its checkpoints in folder, gathering each batch of
// notices, while work runs.
async function follow(
  t: TestContext,
  warehouse: Warehouse,
  folder: string,
  batches: StreamNotice[][],
  work: () => Promise<void>,
) {
  const stop = new AbortController();
  const following = followWarehouse(
    warehouse,
    join(folder, 'positions'),
    AbortSignal.any([t.signal, stop.signal]),
    async (notices) => {
      batches.push(notices);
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

// A poll reads the warehouse on devbox about once a second; this is enough
// time for the first, a baseline.
const baseline = 3000;

// Each wait ends at the test's limit, well before the target's 300 s.
test(
  'a restart announces the load made while Ambient was stopped, and no load it announced, that came before it first ran or of a connector not selected',
  { timeout: 60_000 },
  async (t) => {
    await using directory = await new TemporaryFiles().directory('ambient-');
    await using database = await warehouses.database({ signal: t.signal });
    const url = database.connectionString;
    using selection = settings(directory.path, ['notes']);
    const warehouse = new Warehouse(directory.path, url);
    await load(url, 'notes');

    const first: StreamNotice[][] = [];
    let announced = '';
    await follow(t, warehouse, directory.path, first, async () => {
      await setTimeout(baseline);
      await load(url, 'diary');
      announced = await load(url, 'notes');
      await waitFor(() => assert.equal(first.length, 1), { signal: t.signal });
    });
    const offline = await load(url, 'notes');
    const second: StreamNotice[][] = [];
    await follow(t, warehouse, directory.path, second, () =>
      waitFor(() => assert.equal(second.length, 1), { signal: t.signal }),
    );

    assert.deepEqual(first, [
      [{ connector: 'notes', view: 'notes_items', changedAt: announced }],
    ]);
    assert.deepEqual(second, [
      [{ connector: 'notes', view: 'notes_items', changedAt: offline }],
    ]);
  },
);

test(
  'a newly selected connector gives no notice for the loads it had, and one for its next load',
  { timeout: 60_000 },
  async (t) => {
    await using directory = await new TemporaryFiles().directory('ambient-');
    await using database = await warehouses.database({ signal: t.signal });
    const url = database.connectionString;
    using selection = settings(directory.path, []);
    const warehouse = new Warehouse(directory.path, url);
    await load(url, 'notes');

    const batches: StreamNotice[][] = [];
    let announced = '';
    await follow(t, warehouse, directory.path, batches, async () => {
      selection.select(
        [{ connector: 'notes', scope: {}, includeAttachments: false }],
        options,
      );
      await setTimeout(baseline);
      announced = await load(url, 'notes');
      await waitFor(() => assert.equal(batches.length, 1), {
        signal: t.signal,
      });
    });

    assert.deepEqual(batches, [
      [{ connector: 'notes', view: 'notes_items', changedAt: announced }],
    ]);
  },
);
