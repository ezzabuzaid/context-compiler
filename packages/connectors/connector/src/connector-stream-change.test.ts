import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { TemporaryFiles } from '@zukhruf/fs';
import { open } from '@zukhruf/sqlite-open';

import {
  Catalog,
  type CopyConfiguration,
  Gauge,
  PassFinished,
  Source,
  type SourceMessage,
  Stream,
  StreamChangeError,
  passChannels,
} from '@eltjs/elt';
import { openDestination, warehouse } from '@eltjs/elt-sqlite';
import { MacOSDocumentParser } from '@eltjs/source-apple-macos/macos-document-parser';
import { Settings } from '@workspace/settings';

import { Connector, CopyCleared, clearedChannel } from './connector.ts';
import { installSettings } from './testing/settings.ts';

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
  override async currentAsOf() {
    return null;
  }
}

class OneSourceConnector extends Connector {
  readonly datedBy = null;
  protected readonly choices = [];
  protected readonly unscoped = [];
  protected readonly storeCopies = [];
  readonly #source: Source;

  constructor(source: Source) {
    super(
      {
        clock: globalThis,
        documentParser: new MacOSDocumentParser(),
        home: '',
        env: {},
        eventKitHelper: '',
      },
      { name: 'one-source', title: 'One Source', folder: '/nonexistent' },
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

test(
  'an import whose stream changed its primary key since the last import clears that copy and loads it again, with only the rows the app holds now, and says it cleared it',
  { timeout: 30_000 },
  async () => {
    await using scratch = await new TemporaryFiles().directory('import-');
    installSettings(join(scratch.path, 'Imports'));
    using settings = new Settings(join(scratch.path, 'Imports'));
    const reads: { stream: string; state: unknown }[] = [];
    const before = new OneSourceConnector(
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
    // The host applies elt's warehouse declaration before the first pass (#6879).
    mkdirSync(settings.directory(selection), { recursive: true });
    {
      using database = openDestination(settings.database(selection));
      warehouse.apply(database, { rows: 'keep' });
    }
    await before.import(settings, selection);
    const after = new OneSourceConnector(
      new RekeyedSource(
        ['chat', 'id'],
        [{ id: 'm1', chat: 'a', text: 'hi again' }],
        reads,
      ),
    );

    const { outcome, heard } = await heardClears(() =>
      after.import(settings, selection),
    );

    assert.deepEqual(outcome, { status: 'imported' });
    assert.equal(settings.connectionFailure(selection), undefined);
    using database = open(settings.database(selection), { readOnly: true });
    assert.deepEqual(
      database
        .prepare('SELECT id, chat, text FROM messages ORDER BY id')
        .all()
        .map((row) => ({ ...row })),
      [{ id: 'm1', chat: 'a', text: 'hi again' }],
    );
    assert.deepEqual(
      database
        .prepare(`SELECT stream, status FROM stream_status ORDER BY stream`)
        .all()
        .map((row) => ({ ...row })),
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
  },
);

test(
  'an import that clears a copy whose stream changed keeps the rows and the checkpoint of every other copy, also of one that failed for another reason',
  { timeout: 30_000 },
  async () => {
    await using scratch = await new TemporaryFiles().directory('import-');
    installSettings(join(scratch.path, 'Imports'));
    using settings = new Settings(join(scratch.path, 'Imports'));
    const reads: { stream: string; state: unknown }[] = [];
    const before = new OneSourceConnector(
      new RekeyedSource(['id'], [{ id: 'm1', chat: 'a', text: 'hi' }], reads),
    );
    const selection = {
      connector: before.name,
      scope: {},
      includeAttachments: false,
    };
    settings.select([selection], { facts: () => before });
    // The host applies elt's warehouse declaration before the first pass (#6879).
    mkdirSync(settings.directory(selection), { recursive: true });
    {
      using database = openDestination(settings.database(selection));
      warehouse.apply(database, { rows: 'keep' });
    }
    await before.import(settings, selection);
    const first = reads.length;
    const after = new OneSourceConnector(
      new RekeyedSource(
        ['chat', 'id'],
        [{ id: 'm1', chat: 'a', text: 'hi' }],
        reads,
        true,
      ),
    );

    await after.import(settings, selection);

    // Each pass of the second import reads the chats from their cursor, also
    // the one after the pass in which the chats failed.
    const resumed = reads
      .slice(first)
      .filter(({ stream }) => stream === 'chats')
      .map(({ state }) => JSON.stringify(state));
    assert.ok(resumed.length >= 2, `${resumed.length} passes read the chats`);
    assert.deepEqual(new Set(resumed), new Set(['{"after":"a"}']));
    using database = open(settings.database(selection), { readOnly: true });
    assert.deepEqual(
      database
        .prepare('SELECT id FROM chats')
        .all()
        .map(({ id }) => id),
      ['a'],
    );
  },
);

test(
  'a watch whose stream changed its primary key since the last import clears that copy and loads it again, with only the rows the app holds now, and says it cleared it',
  { timeout: 60_000 },
  async () => {
    await using scratch = await new TemporaryFiles().directory('import-');
    installSettings(join(scratch.path, 'Imports'));
    using settings = new Settings(join(scratch.path, 'Imports'));
    const reads: { stream: string; state: unknown }[] = [];
    const before = new OneSourceConnector(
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
    // The host applies elt's warehouse declaration before the first pass (#6879).
    mkdirSync(settings.directory(selection), { recursive: true });
    {
      using database = openDestination(settings.database(selection));
      warehouse.apply(database, { rows: 'keep' });
    }
    await before.import(settings, selection);
    const rekeyed = new RekeyedSource(
      ['chat', 'id'],
      [{ id: 'm1', chat: 'a', text: 'hi again' }],
      reads,
    );
    const after = new OneSourceConnector(rekeyed);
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
    using database = open(settings.database(selection), { readOnly: true });
    assert.deepEqual(
      database
        .prepare('SELECT id, chat, text FROM messages ORDER BY id')
        .all()
        .map((row) => ({ ...row })),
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
  },
);
