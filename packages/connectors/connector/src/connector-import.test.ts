import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

import { TemporaryFiles } from '@zukhruf/fs';
import { open } from '@zukhruf/sqlite-open';

import {
  Catalog,
  Gauge,
  PassFinished,
  Source,
  type SourceMessage,
  Stream,
  passChannels,
} from '@eltjs/elt';
import { openDestination, warehouse } from '@eltjs/elt-sqlite';
import { MacOSDocumentParser } from '@eltjs/source-apple-macos/macos-document-parser';
import { Settings } from '@workspace/settings';

import { Connector } from './connector.ts';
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

test(
  'an import whose signal aborts stops at its next note, records the pass cancelled and no failure, and the next import resumes from the saved cursor',
  { timeout: 10_000 },
  async () => {
    await using scratch = await new TemporaryFiles().directory('import-');
    const reads: unknown[] = [];
    const paused = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const connector = new OneSourceConnector(
      new TwoNotesSource(reads, () => {
        paused.resolve();
        return resume.promise;
      }),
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
    // The host applies elt's warehouse declaration before the first pass (#6879).
    mkdirSync(settings.directory(selection), { recursive: true });
    {
      using database = openDestination(settings.database(selection));
      warehouse.apply(database, { rows: 'keep' });
    }
    const stop = new AbortController();
    const lost = 'The flight is no longer this pass’s';
    const first = connector.import(settings, selection, stop.signal);
    const stopped = assert.rejects(first, (error) => error === lost);
    await paused.promise;

    stop.abort(lost);
    resume.resolve();
    await stopped;
    // What status shows until the next pass: a stop is not a failure.
    const failure = settings.connectionFailure(selection);
    const next = await connector.import(settings, selection);

    assert.equal(failure, undefined);
    assert.deepEqual(next, { status: 'imported' });
    assert.deepEqual(reads.slice(1), [{ after: 1 }]);
    using database = open(settings.database(selection), {
      readOnly: true,
    });
    assert.deepEqual(
      database
        .prepare('SELECT status FROM sync_attempts ORDER BY attempt_id')
        .all()
        .map(({ status }) => status),
      ['cancelled', 'succeeded'],
    );
    assert.deepEqual(
      database
        .prepare('SELECT id FROM notes ORDER BY id')
        .all()
        .map(({ id }) => id),
      ['n1', 'n2'],
    );
  },
);

test(
  'a pass whose process was killed is recorded failed once the next import begins, and that import resumes from its last checkpoint',
  { timeout: 30_000 },
  async () => {
    await using scratch = await new TemporaryFiles().directory('import-');
    installSettings(join(scratch.path, 'Imports'));
    using settings = new Settings(join(scratch.path, 'Imports'));
    const reads: unknown[] = [];
    const connector = new OneSourceConnector(
      new TwoNotesSource(reads, async () => {}),
    );
    const selection = {
      connector: connector.name,
      scope: {},
      includeAttachments: false,
    };
    settings.select([selection], {
      facts: () => connector,
    });
    // The host applies elt's warehouse declaration before the first pass (#6879).
    mkdirSync(settings.directory(selection), { recursive: true });
    {
      using database = openDestination(settings.database(selection));
      warehouse.apply(database, { rows: 'keep' });
    }
    // The same import in a process of its own, whose source commits the
    // first note and then waits until the process is killed, as a process
    // that runs out of memory or is quit mid-pass leaves its pass.
    const pass = `
      const { Catalog, Gauge, Source, Stream } = await import('@eltjs/elt');
      class Unchanging extends Gauge { async read() { return 0; } }
      const { Settings } = await import('@workspace/settings');
      const { MacOSDocumentParser } = await import('@eltjs/source-apple-macos/macos-document-parser');
      const { Connector } = await import(process.env.CONNECTOR);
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
        async currentAsOf() { return null; }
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
          super({ documentParser: new MacOSDocumentParser(), eventKitHelper: '', home: '', env: {}, clock: globalThis }, { name: 'one-source', title: 'One Source', folder: '/nonexistent' });
        }
        sources() { return [new TwoNotesSource()]; }
      }
      await new OneSourceConnector().import(new Settings(process.env.STORE), JSON.parse(process.env.SELECTION));
    `;
    const killed = spawn(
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
        },
        stdio: ['ignore', 'pipe', 'inherit'],
      },
    );
    await once(killed.stdout, 'data');
    killed.kill('SIGKILL');
    await once(killed, 'exit');

    const next = await connector.import(settings, selection);

    assert.deepEqual(next, { status: 'imported' });
    assert.deepEqual(reads, [{ after: 1 }]);
    using database = open(settings.database(selection), {
      readOnly: true,
    });
    assert.deepEqual(
      database
        .prepare(
          'SELECT status, error, failure_type FROM sync_attempts ORDER BY attempt_id',
        )
        .all()
        .map((row) => ({ ...row })),
      [
        {
          status: 'failed',
          error: 'The process running this pass ended before the pass did',
          failure_type: 'system',
        },
        { status: 'succeeded', error: null, failure_type: null },
      ],
    );
    assert.deepEqual(
      database
        .prepare(
          'SELECT attempt_id, stream, status FROM extraction_coverage ORDER BY attempt_id',
        )
        .all()
        .map((row) => ({ ...row })),
      [
        { attempt_id: 1, stream: 'notes', status: 'failed' },
        { attempt_id: 2, stream: 'notes', status: 'succeeded' },
      ],
    );
  },
);

test(
  'an import whose signal aborts once its pass committed is imported with its pass succeeded, and the next import has the text of the files it stored',
  { timeout: 30_000 },
  async () => {
    await using scratch = await new TemporaryFiles().directory('import-');
    const file = join(scratch.path, 'Store/invoice.txt');
    await mkdir(join(scratch.path, 'Store'));
    await writeFile(file, 'Careem invoice 4471');
    const connector = new OneSourceConnector(new OneFileSource(file));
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
    // The host applies elt's warehouse declaration before the first pass (#6879).
    mkdirSync(settings.directory(selection), { recursive: true });
    {
      using database = openDestination(settings.database(selection));
      warehouse.apply(database, { rows: 'keep' });
    }
    const read = (sql: string) => {
      using database = open(settings.database(selection), {
        readOnly: true,
      });
      return database
        .prepare(sql)
        .all()
        .map((row) => ({ ...row }));
    };
    const stop = new AbortController();
    // The pass is recorded before its end is published, so the signal aborts
    // after the pass committed. The text may be read by then or not: each
    // commit starts a refresh of the derived data while the pass goes on.
    const abort = (message: unknown) => {
      if (message instanceof PassFinished) stop.abort();
    };
    using subscription = new DisposableStack();
    passChannels.finish.subscribe(abort);
    subscription.defer(() => passChannels.finish.unsubscribe(abort));

    const first = await connector.import(settings, selection, stop.signal);
    const next = await connector.import(settings, selection);

    assert.deepEqual(first, { status: 'imported' });
    assert.deepEqual(next, { status: 'imported' });
    assert.deepEqual(
      read('SELECT status FROM sync_attempts ORDER BY attempt_id'),
      [{ status: 'succeeded' }, { status: 'succeeded' }],
    );
    assert.deepEqual(read('SELECT content FROM attachment_text'), [
      { content: 'Careem invoice 4471' },
    ]);
  },
);
