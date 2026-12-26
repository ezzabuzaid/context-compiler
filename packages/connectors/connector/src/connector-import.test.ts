import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

import { Latch, SemaphoreSlim } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';
import { Command } from '@zukhruf/process';
import { Postgres } from '@zukhruf/testing/postgres';
import postgres from 'postgres';

import {
  Catalog,
  Gauge,
  PassFinished,
  Source,
  type SourceMessage,
  Stream,
  type Upstream,
  passChannels,
} from '@eltjs/elt';
import {
  postgresSession,
  warehouse as warehouseDeclaration,
} from '@eltjs/elt-postgresql';
import { MacOSDocumentParser } from '@eltjs/source-apple-macos/macos-document-parser';
import { Settings } from '@workspace/settings';

import { Connector } from './connector.ts';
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

// An app whose store lists two notes. Each read records the cursor it was
// handed; a read from the start pauses after the first note until the test
// lets it go on.
class TwoNotesSource extends LiveSource {
  readonly identity = 'two-notes';
  protected readonly catalog = new Catalog([
    new Stream({
      name: 'notes',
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
  readonly #reads: unknown[];
  readonly #pause: () => Promise<void>;

  constructor(reads: unknown[], pause: () => Promise<void>) {
    super();
    this.#reads = reads;
    this.#pause = pause;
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

  protected override async *extract(
    _configuration: unknown,
    state: unknown,
  ): AsyncGenerator<SourceMessage> {
    this.#reads.push(state);
    const resumed =
      typeof state === 'object' &&
      state !== null &&
      'after' in state &&
      state.after === 1;
    if (!resumed) {
      yield { stream: 'notes', data: { id: 'n1' } };
      yield { type: 'STATE', stream: 'notes', state: { after: 1 } };
      await this.#pause();
    }
    yield { stream: 'notes', data: { id: 'n2' } };
    yield { type: 'STATE', stream: 'notes', state: { after: 2 } };
  }
}

// An app with one file in its store, whose copy the import stores.
class OneFileSource extends LiveSource {
  readonly identity = 'one-file';
  protected readonly catalog = new Catalog([
    new Stream({
      name: 'documents',
      jsonSchema: {
        type: 'object',
        description: 'One file.',
        properties: { name: { type: 'string', description: 'The file.' } },
        required: ['name'],
      },
      primaryKey: ['name'],
      supportedSyncModes: ['incremental'],
      supportsFileTransfer: true,
      sourceDefinedCursor: true,
    }),
  ]);
  readonly #file: string;

  constructor(file: string) {
    super();
    this.#file = file;
  }

  override coverage() {
    return { description: 'The file.', selection: {} };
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
    yield {
      stream: 'documents',
      data: { name: 'invoice.txt' },
      file: this.#file,
    };
    yield { type: 'STATE', stream: 'documents', state: null };
  }
}

class OneSourceConnector extends Connector {
  readonly datedBy = null;
  protected readonly choices = [];
  protected readonly unscoped = [];
  protected readonly storeCopies = [];
  readonly #source: Source;

  constructor(source: Source, warehouse: string) {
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

test('an import whose signal aborts stops at its next note, records the pass cancelled and no failure, and the next import resumes from the saved cursor', async (t) => {
  await using scratch = await new TemporaryFiles().directory('import-');
  await using database = await warehouses.database({ signal: t.signal });
  const reads: unknown[] = [];
  const paused = new Latch();
  const resume = new Latch();
  const connector = new OneSourceConnector(
    new TwoNotesSource(reads, () => {
      paused.open();
      return resume.wait();
    }),
    database.connectionString,
  );
  installSettings(join(scratch.path, 'Imports'));
  using settings = new Settings(join(scratch.path, 'Imports'));
  const selection = {
    connector: connector.name,
    scope: {},
    includeAttachments: false,
  };
  settings.select([selection], {
    facts: () => connector,
  });
  const stop = new AbortController();
  const lost = 'The flight is no longer this pass’s';
  const first = connector.import(settings, selection, stop.signal);
  const stopped = assert.rejects(first, (error) => error === lost);
  await paused.wait();

  stop.abort(lost);
  resume.open();
  await stopped;
  // What status shows until the next pass: a stop is not a failure.
  const failure = settings.connectionFailure(selection);
  const next = await connector.import(settings, selection, t.signal);

  assert.equal(failure, undefined);
  assert.deepEqual(next, { status: 'imported' });
  assert.deepEqual(reads.slice(1), [{ after: 1 }]);
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT status FROM marts.sync_attempts ORDER BY attempt_id',
    ),
    [{ status: 'cancelled' }, { status: 'succeeded' }],
  );
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT id FROM marts.one_source_notes ORDER BY id',
    ),
    [{ id: 'n1' }, { id: 'n2' }],
  );
});

test('an import whose signal aborts while it discovers its streams rejects with the reason, and keeps no connection failure', async (t) => {
  await using scratch = await new TemporaryFiles().directory('import-');
  await using database = await warehouses.database({ signal: t.signal });
  const discovering = new Latch();
  // A source whose discovery asks its upstream, which answers only once the
  // discovery stops.
  const source = new (class extends TwoNotesSource {
    override async discover({
      signal,
    }: {
      readonly signal: AbortSignal;
    }): Promise<Catalog> {
      discovering.open();
      await once(signal, 'abort');
      throw signal.reason;
    }
  })([], async () => {});
  const connector = new OneSourceConnector(source, database.connectionString);
  installSettings(join(scratch.path, 'Imports'));
  using settings = new Settings(join(scratch.path, 'Imports'));
  const selection = {
    connector: connector.name,
    scope: {},
    includeAttachments: false,
  };
  settings.select([selection], {
    facts: () => connector,
  });
  const stop = new AbortController();
  const lost = 'The flight is no longer this pass’s';
  const first = connector.import(settings, selection, stop.signal);
  const stopped = assert.rejects(first, (error) => error === lost);
  await discovering.wait();

  stop.abort(lost);

  await stopped;
  assert.equal(settings.connectionFailure(selection), undefined);
});

test('a pass whose process was killed is recorded failed once the next import begins, and that import resumes from its last checkpoint', async (t) => {
  await using scratch = await new TemporaryFiles().directory('import-');
  await using database = await warehouses.database({ signal: t.signal });
  installSettings(join(scratch.path, 'Imports'));
  using settings = new Settings(join(scratch.path, 'Imports'));
  const reads: unknown[] = [];
  const connector = new OneSourceConnector(
    new TwoNotesSource(reads, async () => {}),
    database.connectionString,
  );
  const selection = {
    connector: connector.name,
    scope: {},
    includeAttachments: false,
  };
  settings.select([selection], {
    facts: () => connector,
  });
  // The same import in a process of its own, whose source commits the
  // first note and then waits until the process is killed, as a process
  // that runs out of memory or is quit mid-pass leaves its pass.
  const pass = `
      const { Catalog, Gauge, Source, Stream } = await import('@eltjs/elt');
      class Unchanging extends Gauge { async read() { return 0; } }
      const { Settings } = await import('@workspace/settings');
      const { MacOSDocumentParser } = await import('@eltjs/source-apple-macos/macos-document-parser');
      const { Connector } = await import(process.env.CONNECTOR);
      const { SemaphoreSlim } = await import('@zukhruf/async');
      class TwoNotesSource extends Source {
        identity = 'two-notes';
        catalog = new Catalog([new Stream({
          name: 'notes',
          jsonSchema: {
            type: 'object',
            description: 'One note.',
            properties: { id: { type: 'string', description: 'The note.' } },
            required: ['id'],
          },
          primaryKey: ['id'],
          supportedSyncModes: ['incremental'],
          sourceDefinedCursor: true,
        })]);
        coverage() { return { description: 'Every note.', selection: {} }; }
        async upstream() { return { kind: 'live' }; }
        async open() { return new AsyncDisposableStack(); }
        changeSignals(streams) { return [{ gauge: new Unchanging(), streams, interval: 1000, timeout: 1000 }]; }
        async *extract() {
          yield { stream: 'notes', data: { id: 'n1' } };
          yield { type: 'STATE', stream: 'notes', state: { after: 1 } };
          process.stdout.write('paused\\n');
          await new Promise(() => setInterval(() => {}, 1 << 30));
        }
      }
      class OneSourceConnector extends Connector {
        datedBy = null;
        choices = [];
        unscoped = [];
        storeCopies = [];
        constructor() {
          super({ documentParser: new MacOSDocumentParser(), eventKitHelper: '', home: '', env: {}, clock: globalThis, admission: new SemaphoreSlim(1), warehouse: process.env.WAREHOUSE }, { name: 'one-source', title: 'One Source', group: 'own', folder: '/nonexistent' });
        }
        sources() { return [new TwoNotesSource()]; }
      }
      // Only the SIGKILL ends this pass, so nothing aborts its signal.
      await new OneSourceConnector().import(new Settings(process.env.STORE), JSON.parse(process.env.SELECTION), new AbortController().signal);
    `;
  await using killed = await new Command(
    process.execPath,
    ['--input-type=module', '-e', pass],
    {
      cwd: join(import.meta.dirname, '..'),
      env: {
        ...process.env,
        CONNECTOR: pathToFileURL(join(import.meta.dirname, 'connector.ts'))
          .href,
        STORE: join(scratch.path, 'Imports'),
        SELECTION: JSON.stringify(selection),
        WAREHOUSE: database.connectionString,
      },
      clock: globalThis,
    },
  ).start({
    stdin: 'ignore',
    stderr: 'inherit',
    ready: { line: 'paused' },
    signal: t.signal,
  });
  killed.signal('SIGKILL');
  await killed.ended;

  const next = await connector.import(settings, selection, t.signal);

  assert.deepEqual(next, { status: 'imported' });
  assert.deepEqual(reads, [{ after: 1 }]);
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT status, error, failure_type FROM marts.sync_attempts ORDER BY attempt_id',
    ),
    [
      {
        status: 'failed',
        error:
          'The session running this pass ended before the pass did: its process stopped, or lost the database',
        failure_type: 'system',
      },
      { status: 'succeeded', error: null, failure_type: null },
    ],
  );
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT attempt_id::int AS attempt_id, stream, status FROM marts.extraction_coverage ORDER BY attempt_id',
    ),
    [
      { attempt_id: 1, stream: 'notes', status: 'failed' },
      { attempt_id: 2, stream: 'notes', status: 'succeeded' },
    ],
  );
});

test('an import whose signal aborts once its pass committed is imported with its pass succeeded, and the next import has the text of the files it stored', async (t) => {
  await using scratch = await new TemporaryFiles().directory('import-');
  await using database = await warehouses.database({ signal: t.signal });
  const file = join(scratch.path, 'Store/invoice.txt');
  await mkdir(join(scratch.path, 'Store'));
  await writeFile(file, 'Careem invoice 4471');
  const source = new OneFileSource(file);
  const connector = new OneSourceConnector(source, database.connectionString);
  installSettings(join(scratch.path, 'Imports'));
  using settings = new Settings(join(scratch.path, 'Imports'));
  const selection = {
    connector: connector.name,
    scope: {},
    includeAttachments: true,
  };
  settings.select([selection], {
    facts: () => connector,
  });
  const stop = new AbortController();
  // The pass is recorded before its end is published, so the signal aborts
  // after the pass committed. The text may be read by then or not: each
  // commit starts a refresh of the derived data while the pass goes on.
  // The channel also carries the passes of the tests that run beside it.
  const abort = (message: unknown) => {
    if (message instanceof PassFinished && message.connection.source === source)
      stop.abort();
  };
  using subscription = new DisposableStack();
  passChannels.finish.subscribe(abort);
  subscription.defer(() => passChannels.finish.unsubscribe(abort));

  const first = await connector.import(settings, selection, stop.signal);
  const next = await connector.import(settings, selection, t.signal);

  assert.deepEqual(first, { status: 'imported' });
  assert.deepEqual(next, { status: 'imported' });
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT status FROM marts.sync_attempts ORDER BY attempt_id',
    ),
    [{ status: 'succeeded' }, { status: 'succeeded' }],
  );
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT content FROM marts.one_source_attachment_text',
    ),
    [{ content: 'Careem invoice 4471' }],
  );
});
