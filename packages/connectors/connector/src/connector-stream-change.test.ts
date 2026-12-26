import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { join } from 'node:path';
import { test } from 'node:test';

import { SemaphoreSlim } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';
import { Postgres } from '@zukhruf/testing/postgres';
import postgres from 'postgres';

import {
  Catalog,
  type CopyConfiguration,
  type FieldSchema,
  Gauge,
  PassFinished,
  Source,
  type SourceMessage,
  StoredRowsRefusedError,
  Stream,
  StreamChangeError,
  type Upstream,
  passChannels,
} from '@eltjs/elt';
import {
  postgresSession,
  warehouse as warehouseDeclaration,
} from '@eltjs/elt-postgresql';
import { MacOSDocumentParser } from '@eltjs/source-apple-macos/macos-document-parser';
import { Settings } from '@workspace/settings';

import { Connector, CopyCleared, clearedChannel } from './connector.ts';
import { installSettings } from './testing/settings.ts';

// The warehouses of these tests, each a database cloned from a template where
// elt-postgresql's warehouse declaration is applied, as the CLI applies it at
// start. The key is the declaration's statements, so a change to them builds
// a new template. Each test file that loads into a warehouse keeps its own
// copy, since the packages here export no testing modules.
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

// The rows a query gives in the warehouse at url, on a session of its own.
async function query(
  url: string,
  text: string,
): Promise<Record<string, unknown>[]> {
  await using sql = postgres(url, { max: 1, onnotice: () => {} });
  return (await sql.unsafe(text)).map((row) =>
    Object.fromEntries(Object.entries(row)),
  );
}

// A store that the first check of a watch reads as changed, and that never
// changes after it.
class Unchanging extends Gauge {
  protected async read() {
    return 0;
  }
}

// A source whose upstream is current whenever it is read.
abstract class LiveSource<
  Context extends AsyncDisposable = AsyncDisposable,
> extends Source<Context> {
  override async upstream(): Promise<Upstream> {
    return { kind: 'live' };
  }
}

class OneSourceConnector extends Connector {
  readonly datedBy = null;
  protected readonly choices = [];
  protected readonly unscoped = [];
  protected readonly storeCopies = [];
  readonly #source: Source;

  constructor(warehouse: string, source: Source) {
    super(
      {
        warehouse,
        clock: globalThis,
        documentParser: new MacOSDocumentParser(),
        home: '',
        env: {},
        eventKitHelper: '',
        admission: new SemaphoreSlim(1),
      },
      {
        name: 'one-source',
        title: 'One Source',
        group: 'own',
        folder: '/nonexistent',
      },
    );
    this.#source = source;
  }

  protected sources() {
    return [this.#source] as const;
  }
}

// An app whose messages are keyed as it is built: a release of its source that
// keys them anew, as elt e6d595cb re-keyed every WhatsApp stream to its id
// (#4456). Its chats never change, and a read of them can fail. Each read
// records the stream it read and the cursor it was handed.
class RekeyedSource extends LiveSource {
  readonly identity = 'rekeyed';
  protected readonly catalog: Catalog;
  readonly #messages: readonly { id: string; chat: string; text: string }[];
  readonly #reads: { stream: string; state: unknown }[];
  readonly #chatsFail: boolean;

  constructor(
    primaryKey: string[],
    messages: readonly { id: string; chat: string; text: string }[],
    reads: { stream: string; state: unknown }[],
    chatsFail = false,
  ) {
    super();
    this.catalog = new Catalog([
      new Stream({
        name: 'messages',
        jsonSchema: {
          type: 'object',
          description: 'One message.',
          properties: {
            id: { type: 'string', description: 'The message.' },
            chat: { type: 'string', description: 'Its chat.' },
            text: { type: 'string', description: 'What it says.' },
          },
          required: ['id', 'chat', 'text'],
        },
        primaryKey,
        supportedSyncModes: ['incremental'],
        sourceDefinedCursor: true,
      }),
      new Stream({
        name: 'chats',
        jsonSchema: {
          type: 'object',
          description: 'One chat.',
          properties: { id: { type: 'string', description: 'The chat.' } },
          required: ['id'],
        },
        primaryKey: ['id'],
        supportedSyncModes: ['incremental'],
        sourceDefinedCursor: true,
      }),
    ]);
    this.#messages = messages;
    this.#reads = reads;
    this.#chatsFail = chatsFail;
  }

  override coverage() {
    return { description: 'Every message.', selection: {} };
  }

  protected override async open() {
    return new AsyncDisposableStack();
  }

  override changeSignals(streams: readonly Stream[]) {
    return [
      { gauge: new Unchanging(), streams, interval: 1000, timeout: 1000 },
    ];
  }

  protected override async *extract(
    { stream }: CopyConfiguration,
    state: unknown,
  ): AsyncGenerator<SourceMessage> {
    this.#reads.push({ stream: stream.name, state });
    if (stream.name === 'chats') {
      if (this.#chatsFail) throw new Error('The chats store is locked');
      if (state === null) yield { stream: 'chats', data: { id: 'a' } };
      yield { type: 'STATE', stream: 'chats', state: { after: 'a' } };
      return;
    }
    for (const message of this.#messages)
      yield { stream: 'messages', data: message };
    yield { type: 'STATE', stream: 'messages', state: { read: true } };
  }
}

// An app whose notes hold a value of the shape that value declares, read whole
// from their upstream, which does not hold every note that was ever loaded.
class NotesSource extends LiveSource {
  readonly identity = 'notes';
  protected readonly catalog: Catalog;
  readonly #notes: readonly { id: string; value: unknown }[];

  constructor(
    value: FieldSchema,
    notes: readonly { id: string; value: unknown }[],
  ) {
    super();
    this.catalog = new Catalog([
      new Stream({
        name: 'notes',
        jsonSchema: {
          type: 'object',
          description: 'One note.',
          properties: {
            id: { type: 'string', description: 'The note.' },
            value,
          },
          required: ['id', 'value'],
        },
        primaryKey: ['id'],
        supportedSyncModes: ['incremental'],
        sourceDefinedCursor: true,
      }),
    ]);
    this.#notes = notes;
  }

  override coverage() {
    return { description: 'Every note.', selection: {} };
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
    for (const note of this.#notes) yield { stream: 'notes', data: note };
    yield { type: 'STATE', stream: 'notes', state: { read: true } };
  }
}

const tags: FieldSchema = {
  type: 'array',
  items: { type: 'string' },
  description: 'Its tags.',
};

// Leaves the notes as an elt from before it recorded shapes stored them: their
// tags in a native text[] column, and no shape recorded for it.
async function storeTagsAsBefore(url: string): Promise<void> {
  await query(
    url,
    `DROP VIEW marts.one_source_notes CASCADE;
    ALTER TABLE _warehouse.raw_one_source_notes
      ALTER COLUMN value TYPE text[] USING ARRAY['old'];
    DELETE FROM _warehouse._elt_shapes`,
  );
}

// The tests of a file run at the same time, and a channel's subscriber hears
// every test's messages, so each test runs its import in an async context of
// its own and hears only the messages published in it, as Node calls a
// subscriber in the async context of the publisher.
const running = new AsyncLocalStorage<unknown[]>();

// Runs load and hears what it published on clearedChannel while it ran.
async function heardClears<T>(
  load: () => Promise<T>,
): Promise<{ outcome: T; heard: unknown[] }> {
  const heard: unknown[] = [];
  const hear = (message: unknown) => {
    if (running.getStore() === heard) heard.push(message);
  };
  clearedChannel.subscribe(hear);
  try {
    return { outcome: await running.run(heard, load), heard };
  } finally {
    clearedChannel.unsubscribe(hear);
  }
}

test('an import whose stream changed its primary key since the last import clears that copy and loads it again, with only the rows the app holds now, and says it cleared it', async (t) => {
  await using scratch = await new TemporaryFiles().directory('import-');
  await using database = await warehouses.database({ signal: t.signal });
  installSettings(join(scratch.path, 'Imports'));
  using settings = new Settings(join(scratch.path, 'Imports'));
  const reads: { stream: string; state: unknown }[] = [];
  const before = new OneSourceConnector(
    database.connectionString,
    new RekeyedSource(
      ['id'],
      [
        { id: 'm1', chat: 'a', text: 'hi' },
        { id: 'm2', chat: 'a', text: 'yo' },
      ],
      reads,
    ),
  );
  const selection = {
    connector: before.name,
    scope: {},
    includeAttachments: false,
  };
  settings.select([selection], { facts: () => before });
  await before.import(settings, selection, t.signal);
  const after = new OneSourceConnector(
    database.connectionString,
    new RekeyedSource(
      ['chat', 'id'],
      [{ id: 'm1', chat: 'a', text: 'hi again' }],
      reads,
    ),
  );

  const { outcome, heard } = await heardClears(() =>
    after.import(settings, selection, t.signal),
  );

  assert.deepEqual(outcome, { status: 'imported' });
  assert.equal(settings.connectionFailure(selection), undefined);
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT id, chat, text FROM marts.one_source_messages ORDER BY id',
    ),
    [{ id: 'm1', chat: 'a', text: 'hi again' }],
  );
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT stream, status FROM marts.stream_status ORDER BY stream',
    ),
    [
      { stream: 'chats', status: 'succeeded' },
      { stream: 'messages', status: 'succeeded' },
    ],
  );
  assert.deepEqual(
    heard.map((message) =>
      message instanceof CopyCleared
        ? {
            stream: message.copy.from.name,
            changed: message.error instanceof StreamChangeError,
          }
        : message,
    ),
    [{ stream: 'messages', changed: true }],
  );
});

test('an import that clears a copy whose stream changed keeps the rows and the checkpoint of every other copy, also of one that failed for another reason', async (t) => {
  await using scratch = await new TemporaryFiles().directory('import-');
  await using database = await warehouses.database({ signal: t.signal });
  installSettings(join(scratch.path, 'Imports'));
  using settings = new Settings(join(scratch.path, 'Imports'));
  const reads: { stream: string; state: unknown }[] = [];
  const before = new OneSourceConnector(
    database.connectionString,
    new RekeyedSource(['id'], [{ id: 'm1', chat: 'a', text: 'hi' }], reads),
  );
  const selection = {
    connector: before.name,
    scope: {},
    includeAttachments: false,
  };
  settings.select([selection], { facts: () => before });
  await before.import(settings, selection, t.signal);
  const first = reads.length;
  const after = new OneSourceConnector(
    database.connectionString,
    new RekeyedSource(
      ['chat', 'id'],
      [{ id: 'm1', chat: 'a', text: 'hi' }],
      reads,
      true,
    ),
  );

  await after.import(settings, selection, t.signal);

  // Each pass of the second import reads the chats from their cursor, also
  // the one after the pass in which the chats failed.
  const resumed = reads
    .slice(first)
    .filter(({ stream }) => stream === 'chats')
    .map(({ state }) => JSON.stringify(state));
  assert.ok(resumed.length >= 2, `${resumed.length} passes read the chats`);
  assert.deepEqual(new Set(resumed), new Set(['{"after":"a"}']));
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT id FROM marts.one_source_chats',
    ),
    [{ id: 'a' }],
  );
});

test('a watch whose stream changed its primary key since the last import clears that copy and loads it again, with only the rows the app holds now, and says it cleared it', async (t) => {
  await using scratch = await new TemporaryFiles().directory('import-');
  await using database = await warehouses.database({ signal: t.signal });
  installSettings(join(scratch.path, 'Imports'));
  using settings = new Settings(join(scratch.path, 'Imports'));
  const reads: { stream: string; state: unknown }[] = [];
  const before = new OneSourceConnector(
    database.connectionString,
    new RekeyedSource(
      ['id'],
      [
        { id: 'm1', chat: 'a', text: 'hi' },
        { id: 'm2', chat: 'a', text: 'yo' },
      ],
      reads,
    ),
  );
  const selection = {
    connector: before.name,
    scope: {},
    includeAttachments: false,
  };
  settings.select([selection], { facts: () => before });
  await before.import(settings, selection, t.signal);
  const rekeyed = new RekeyedSource(
    ['chat', 'id'],
    [{ id: 'm1', chat: 'a', text: 'hi again' }],
    reads,
  );
  const after = new OneSourceConnector(database.connectionString, rekeyed);
  // The watch runs until the messages copy loaded completely, or until the
  // time a watch takes to retry a failed copy once has long passed.
  const stop = new AbortController();
  const loaded = (message: unknown) => {
    if (
      message instanceof PassFinished &&
      message.connection.source === rekeyed &&
      message.outcomes.some(
        ({ copy, failures }) =>
          copy.from.name === 'messages' && failures.length === 0,
      )
    )
      stop.abort();
  };
  using subscription = new DisposableStack();
  passChannels.finish.subscribe(loaded);
  subscription.defer(() => passChannels.finish.unsubscribe(loaded));
  const timeout = setTimeout(() => stop.abort(), 30_000);
  subscription.defer(() => clearTimeout(timeout));

  const { outcome, heard } = await heardClears(() =>
    after.watch(settings, selection, stop.signal),
  );

  assert.deepEqual(outcome, { status: 'imported' });
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT id, chat, text FROM marts.one_source_messages ORDER BY id',
    ),
    [{ id: 'm1', chat: 'a', text: 'hi again' }],
  );
  assert.deepEqual(
    heard.map((message) =>
      message instanceof CopyCleared
        ? {
            stream: message.copy.from.name,
            changed: message.error instanceof StreamChangeError,
          }
        : message,
    ),
    [{ stream: 'messages', changed: true }],
  );
});

test('an import whose stored rows the warehouse refuses for the shape of a column clears that copy and loads it again, with only the rows the app holds now, and says it cleared it', async (t) => {
  await using scratch = await new TemporaryFiles().directory('import-');
  await using database = await warehouses.database({ signal: t.signal });
  installSettings(join(scratch.path, 'Imports'));
  using settings = new Settings(join(scratch.path, 'Imports'));
  const before = new OneSourceConnector(
    database.connectionString,
    new NotesSource(tags, [
      { id: 'n1', value: ['old'] },
      { id: 'n2', value: ['old'] },
    ]),
  );
  const selection = {
    connector: before.name,
    scope: {},
    includeAttachments: false,
  };
  settings.select([selection], { facts: () => before });
  await before.import(settings, selection, t.signal);
  await storeTagsAsBefore(database.connectionString);
  const after = new OneSourceConnector(
    database.connectionString,
    new NotesSource(tags, [{ id: 'n1', value: ['new'] }]),
  );

  const { outcome, heard } = await heardClears(() =>
    after.import(settings, selection, t.signal),
  );

  assert.deepEqual(outcome, { status: 'imported' });
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT status, error FROM marts.sync_status',
    ),
    [{ status: 'succeeded', error: null }],
  );
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT id, value FROM marts.one_source_notes ORDER BY id',
    ),
    [{ id: 'n1', value: ['new'] }],
  );
  assert.deepEqual(
    heard.map((message) =>
      message instanceof CopyCleared
        ? {
            stream: message.copy.from.name,
            refused: message.error instanceof StoredRowsRefusedError,
          }
        : message,
    ),
    [{ stream: 'notes', refused: true }],
  );
});

test('a watch whose stored rows the warehouse refuses for the shape of a column clears that copy and loads it again with no change of the app, and says it cleared it', async (t) => {
  await using scratch = await new TemporaryFiles().directory('import-');
  await using database = await warehouses.database({ signal: t.signal });
  installSettings(join(scratch.path, 'Imports'));
  using settings = new Settings(join(scratch.path, 'Imports'));
  const before = new OneSourceConnector(
    database.connectionString,
    new NotesSource(tags, [
      { id: 'n1', value: ['old'] },
      { id: 'n2', value: ['old'] },
    ]),
  );
  const selection = {
    connector: before.name,
    scope: {},
    includeAttachments: false,
  };
  settings.select([selection], { facts: () => before });
  await before.import(settings, selection, t.signal);
  await storeTagsAsBefore(database.connectionString);
  const source = new NotesSource(tags, [{ id: 'n1', value: ['new'] }]);
  const after = new OneSourceConnector(database.connectionString, source);
  // The watch runs until the notes loaded completely, or until the time a
  // watch takes to retry a failed copy once has long passed.
  const stop = new AbortController();
  const loaded = (message: unknown) => {
    if (
      message instanceof PassFinished &&
      message.connection.source === source &&
      message.outcomes.every(({ failures }) => failures.length === 0)
    )
      stop.abort();
  };
  using subscription = new DisposableStack();
  passChannels.finish.subscribe(loaded);
  subscription.defer(() => passChannels.finish.unsubscribe(loaded));
  const timeout = setTimeout(() => stop.abort(), 30_000);
  subscription.defer(() => clearTimeout(timeout));

  const { outcome, heard } = await heardClears(() =>
    after.watch(settings, selection, stop.signal),
  );

  assert.deepEqual(outcome, { status: 'imported' });
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT status, error FROM marts.sync_status',
    ),
    [{ status: 'succeeded', error: null }],
  );
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT id, value FROM marts.one_source_notes ORDER BY id',
    ),
    [{ id: 'n1', value: ['new'] }],
  );
  assert.deepEqual(
    heard.map((message) =>
      message instanceof CopyCleared
        ? {
            stream: message.copy.from.name,
            refused: message.error instanceof StoredRowsRefusedError,
          }
        : message,
    ),
    [{ stream: 'notes', refused: true }],
  );
});

test('an import whose stored rows break a constraint of the table under a new type fails and keeps them, since a load from the start would break it again', async (t) => {
  await using scratch = await new TemporaryFiles().directory('import-');
  await using database = await warehouses.database({ signal: t.signal });
  installSettings(join(scratch.path, 'Imports'));
  using settings = new Settings(join(scratch.path, 'Imports'));
  const before = new OneSourceConnector(
    database.connectionString,
    new NotesSource({ type: 'integer', description: 'Its size.' }, [
      { id: 'n1', value: 5 },
    ]),
  );
  const selection = {
    connector: before.name,
    scope: {},
    includeAttachments: false,
  };
  settings.select([selection], { facts: () => before });
  await before.import(settings, selection, t.signal);
  await query(
    database.connectionString,
    "ALTER TABLE _warehouse.raw_one_source_notes ADD CHECK (pg_typeof(value) = 'bigint'::regtype)",
  );
  const after = new OneSourceConnector(
    database.connectionString,
    new NotesSource({ type: 'string', description: 'Its size.' }, [
      { id: 'n2', value: 'five' },
    ]),
  );

  const { heard } = await heardClears(() =>
    after.import(settings, selection, t.signal),
  );

  const [status] = await query(
    database.connectionString,
    'SELECT status, error FROM marts.sync_status',
  );
  assert.equal(status?.['status'], 'failed');
  assert.match(String(status['error']), /do not fit the new shape/);
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT id FROM marts.one_source_notes',
    ),
    [{ id: 'n1' }],
  );
  assert.deepEqual(heard, []);
});
