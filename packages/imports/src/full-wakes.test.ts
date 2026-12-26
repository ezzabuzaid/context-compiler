import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';

import { SemaphoreSlim, poll, untilAborted } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';
import { PowerHelper, type PowerState } from '@zukhruf/powerd';
import { FakePowerHelper } from '@zukhruf/powerd/testing';
import { Postgres } from '@zukhruf/testing/postgres';
import postgres from 'postgres';

import {
  Catalog,
  type CopyConfiguration,
  Gauge,
  Source,
  type SourceMessage,
  Stream,
  type Upstream,
} from '@eltjs/elt';
import {
  postgresSession,
  warehouse as warehouseDeclaration,
} from '@eltjs/elt-postgresql';
import { MacOSDocumentParser } from '@eltjs/source-apple-macos/macos-document-parser';
import { Connector } from '@workspace/connector/connector';
import { Settings, openSettingsDatabase } from '@workspace/settings';

import { FullWakes } from './full-wakes.ts';

// The warehouses of these tests, each a database cloned from a template where
// elt-postgresql's warehouse declaration is applied, as the CLI applies it at
// start. A copy of the template of the connector tests
// (packages/connectors/connector/src/*.test.ts), since the packages here
// export no testing modules.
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

const fullWake: PowerState = {
  system: 'fullWake',
  source: 'battery',
  thermal: 'nominal',
};
const darkWake: PowerState = { ...fullWake, system: 'darkWake' };

// How often a watch reads a store's change signal.
const checkMs = 50;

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

// The status of each pass the warehouse at url recorded, oldest first.
async function attempts(url: string): Promise<unknown[]> {
  const rows = await query(
    url,
    'SELECT status FROM _warehouse.sync_attempts ORDER BY id',
  );
  return rows.map(({ status }) => status);
}

// The statuses of the passes once they are what is wanted, or as they are
// after 20 seconds.
async function attemptsOnce(
  url: string,
  wanted: (statuses: unknown[]) => boolean,
): Promise<unknown[]> {
  const found = await poll(
    async () => {
      const statuses = await attempts(url);
      return wanted(statuses) ? statuses : undefined;
    },
    {
      interval: checkMs,
      signal: undefined,
      clock: globalThis,
      deadline: performance.now() + 20_000,
    },
  );
  return found ?? (await attempts(url));
}

// An app's notes: a version its writes raise, which the watch reads as the
// store's change signal, and how often the watch read it.
class Notes {
  version = 0;
  reads = 0;
  readonly titles: string[];

  constructor(titles: readonly string[]) {
    this.titles = [...titles];
  }

  write(title: string): void {
    this.titles.push(title);
    this.version += 1;
  }
}

class NotesVersion extends Gauge<number> {
  readonly #notes: Notes;

  constructor(notes: Notes) {
    super();
    this.#notes = notes;
  }

  protected async read(): Promise<number> {
    this.#notes.reads += 1;
    return this.#notes.version;
  }
}

const notesStream = new Stream({
  name: 'notes',
  jsonSchema: {
    type: 'object',
    description: 'One note.',
    properties: { title: { type: 'string', description: 'Its title.' } },
    required: ['title'],
  },
  primaryKey: ['title'],
  supportedSyncModes: ['incremental'],
  sourceDefinedCursor: true,
});

// A source of the notes app, whose upstream is current whenever it is read.
abstract class NotesSource extends Source {
  readonly identity = 'notes';
  protected readonly catalog = new Catalog([notesStream]);
  protected readonly notes: Notes;

  constructor(notes: Notes) {
    super();
    this.notes = notes;
  }

  override coverage() {
    return { description: 'Every note.', selection: {} };
  }

  override async upstream(): Promise<Upstream> {
    return { kind: 'live' };
  }

  protected override async open() {
    return new AsyncDisposableStack();
  }

  override changeSignals(streams: readonly Stream[]) {
    return [
      {
        gauge: new NotesVersion(this.notes),
        streams,
        interval: checkMs,
        timeout: 1000,
      },
    ];
  }
}

class ReadNotes extends NotesSource {
  protected override async *extract(): AsyncGenerator<SourceMessage> {
    for (const title of this.notes.titles)
      yield { stream: 'notes', data: { title } };
    yield {
      type: 'STATE',
      stream: 'notes',
      state: { version: this.notes.version },
    };
  }
}

// A read that gives its notes and then waits until its pass stops, as a long
// scan of a big store does.
class EndlessNotes extends NotesSource {
  protected override async *extract(
    _configuration: CopyConfiguration,
    _state: unknown,
    _partition: unknown,
    _context: AsyncDisposable,
    signal: AbortSignal | undefined,
  ): AsyncGenerator<SourceMessage> {
    for (const title of this.notes.titles)
      yield { stream: 'notes', data: { title } };
    await untilAborted(new Promise(() => {}), signal);
  }
}

class NotesConnector extends Connector {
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
        admission: new SemaphoreSlim(2),
      },
      { name: 'notes', title: 'Notes', group: 'own', folder: '/nonexistent' },
    );
    this.#source = source;
  }

  protected sources() {
    return [this.#source] as const;
  }
}

// The connector's import watched in each full wake that the fake helper
// reports, from a Mac in state, into a warehouse of its own. wakes has the
// signal of each wake the watch was given, oldest first. Disposal stops the
// watch, waits for it, and drops the warehouse.
async function watchedInFullWakes(
  source: Source,
  state: PowerState,
  signal: AbortSignal,
) {
  const stack = new AsyncDisposableStack();
  try {
    const scratch = stack.use(
      await new TemporaryFiles().directory('full-wakes-'),
    );
    const database = stack.use(await warehouses.database({ signal }));
    const root = join(scratch.path, 'Imports');
    {
      // settings.sqlite, made as the CLI makes it at start.
      using file = openSettingsDatabase(root);
      Settings.declaration.apply(file, { rows: 'keep' });
    }
    const settings = stack.use(new Settings(root));
    const connector = new NotesConnector(database.connectionString, source);
    const selection = {
      connector: connector.name,
      scope: {},
      includeAttachments: false,
    };
    settings.select([selection], { facts: () => connector });
    const fake = stack.use(new FakePowerHelper(scratch.path, state));
    const power = stack.use(await new PowerHelper(fake.path).start());
    const watches: Promise<unknown>[] = [];
    const stop = new AbortController();
    stack.defer(async () => {
      stop.abort();
      await Promise.allSettled(watches);
    });
    const fullWakes = stack.use(new FullWakes(power));
    const wakes: AbortSignal[] = [];
    watches.push(
      fullWakes.keep((wake) => {
        wakes.push(wake);
        const watch = connector.watch(settings, selection, wake);
        watches.push(watch);
        return watch;
      }, stop.signal),
    );
    return {
      url: database.connectionString,
      fake,
      wakes,
      [Symbol.asyncDispose]: () => stack.disposeAsync(),
    };
  } catch (error) {
    await stack.disposeAsync();
    throw error;
  }
}

test('a watch that starts in a dark wake records no pass until the Mac is in a full wake, then one first pass', async (t) => {
  const notes = new Notes(['groceries']);
  await using watched = await watchedInFullWakes(
    new ReadNotes(notes),
    darkWake,
    t.signal,
  );

  // An acknowledged sleep: every power event before it was handled.
  await watched.fake.sleep();
  const wakesInDarkWake = watched.wakes.length;
  const inDarkWake = await attempts(watched.url);
  await watched.fake.change(fullWake);
  const inFullWake = await attemptsOnce(
    watched.url,
    (statuses) => statuses.length > 0 && !statuses.includes('running'),
  );
  // The watch reads the change signal again after the pass, and the sleep is
  // acknowledged once a pass that a read started is recorded.
  const readsAtPass = notes.reads;
  const readAgain = await poll(
    async () => (notes.reads >= readsAtPass + 5 ? true : undefined),
    {
      interval: checkMs,
      signal: undefined,
      clock: globalThis,
      deadline: performance.now() + 20_000,
    },
  );
  await watched.fake.sleep();

  assert.equal(wakesInDarkWake, 0);
  assert.deepEqual(inDarkWake, []);
  assert.deepEqual(inFullWake, ['succeeded']);
  assert.equal(readAgain, true);
  assert.deepEqual(await attempts(watched.url), ['succeeded']);
});

test('a sleep is acknowledged only once the pass in flight is recorded as cancelled', async (t) => {
  await using watched = await watchedInFullWakes(
    new EndlessNotes(new Notes([])),
    fullWake,
    t.signal,
  );
  const running = await attemptsOnce(watched.url, (statuses) =>
    statuses.includes('running'),
  );

  await watched.fake.sleep();

  assert.deepEqual(running, ['running']);
  assert.deepEqual(await attempts(watched.url), ['cancelled']);
});

test('after a sleep, a dark wake runs no pass for a change, and the next full wake runs one that reads it', async (t) => {
  const notes = new Notes(['groceries']);
  await using watched = await watchedInFullWakes(
    new ReadNotes(notes),
    fullWake,
    t.signal,
  );
  await attemptsOnce(watched.url, (statuses) => statuses.includes('succeeded'));
  await watched.fake.sleep();

  await watched.fake.change(darkWake);
  notes.write('rent');
  // An acknowledged sleep: every power event before it was handled.
  await watched.fake.sleep();
  const wakesInDarkWake = watched.wakes.map(({ aborted }) => aborted);
  const inDarkWake = await attempts(watched.url);
  await watched.fake.change(fullWake);
  const inFullWake = await attemptsOnce(
    watched.url,
    (statuses) => statuses.length > 1 && !statuses.includes('running'),
  );

  assert.deepEqual(wakesInDarkWake, [true]);
  assert.deepEqual(inDarkWake, ['succeeded']);
  assert.deepEqual(inFullWake, ['succeeded', 'succeeded']);
  assert.deepEqual(
    await query(
      watched.url,
      'SELECT title FROM marts.notes_notes ORDER BY title',
    ),
    [{ title: 'groceries' }, { title: 'rent' }],
  );
});

test('a full wake that turns into a dark wake stops the pass in flight before any sleep', async (t) => {
  await using watched = await watchedInFullWakes(
    new EndlessNotes(new Notes([])),
    fullWake,
    t.signal,
  );
  await attemptsOnce(watched.url, (statuses) => statuses.includes('running'));

  await watched.fake.change(darkWake);

  assert.deepEqual(
    await attemptsOnce(watched.url, (statuses) =>
      statuses.includes('cancelled'),
    ),
    ['cancelled'],
  );
});
