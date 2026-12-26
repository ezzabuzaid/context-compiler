import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { Latch, SemaphoreSlim, poll, untilAborted } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';
import { PowerHelper } from '@zukhruf/powerd';
import { FakePowerHelper } from '@zukhruf/powerd/testing';
import { Client } from '@zukhruf/tcc';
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
  checkedUpstream,
} from '@eltjs/elt';
import {
  grantReading,
  postgresSession,
  warehouse as warehouseDeclaration,
} from '@eltjs/elt-postgresql';
import type { ImportScope } from '@eltjs/source-apple-macos/import-scope';
import { MacOSDocumentParser } from '@eltjs/source-apple-macos/macos-document-parser';
import { accounts } from '@workspace/connector/choice';
import { Connector } from '@workspace/connector/connector';
import {
  type Selection,
  Settings,
  openSettingsDatabase,
} from '@workspace/settings';

import { BackgroundWatch } from './background-watch.ts';
import { Imports, type SyncObserver, type WatchObserver } from './imports.ts';
import { type Helper, Installation, type Job } from './installation.ts';
import { Parsing } from './parsing.ts';

// The warehouses of these tests. The CLI's main.ts names the real warehouse
// itself, so no test runs a command that reaches a warehouse. A copy of the
// template of full-wakes.test.ts, since the packages here export no testing
// modules.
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

async function query(
  url: string,
  text: string,
): Promise<Record<string, unknown>[]> {
  await using sql = postgres(url, { max: 1, onnotice: () => {} });
  return (await sql.unsafe(text)).map((row) =>
    Object.fromEntries(Object.entries(row)),
  );
}

// What an app keeps: the titles of each account's notes, oldest first. reads
// has the accounts and the checkpoint of each read a source was asked for.
class App {
  readonly notes: Record<string, string[]>;
  readonly reads: { accounts: readonly string[]; from: unknown }[] = [];
  // While endless, a read waits for its stop once it gave its notes, as a long
  // scan of a big store does.
  endless = false;
  // The streams whose reads fail, each with this error.
  broken: readonly string[] = [];
  // Whether the app keeps an archive too, a store that no read can open, which
  // the connector reads over a connection of its own.
  archived = false;
  // What a discovery of the app's streams waits for.
  discovery: () => Promise<void> = async () => {};
  discoveries = 0;

  constructor(notes: Record<string, string[]>) {
    this.notes = notes;
  }
}

class NoteCount extends Gauge<number> {
  readonly #app: App;

  constructor(app: App) {
    super();
    this.#app = app;
  }

  protected async read(): Promise<number> {
    return Object.values(this.#app.notes).flat().length;
  }
}

const stream = (name: string, key: string) =>
  new Stream({
    name,
    jsonSchema: {
      type: 'object',
      description: `One of the ${name}.`,
      properties: { [key]: { type: 'string', description: 'What names it.' } },
      required: [key],
    },
    primaryKey: [key],
    supportedSyncModes: ['full_refresh', 'incremental'],
    sourceDefinedCursor: true,
  });
const notesStream = stream('notes', 'title');
const accountsStream = stream('accounts', 'id');

// Reads the notes after the checkpoint, which counts the notes read, so a
// checkpoint of another scope skips notes.
class NotesSource extends Source {
  readonly identity = 'notes';
  protected readonly catalog = new Catalog([notesStream, accountsStream]);
  readonly #app: App;
  readonly #scope: ImportScope;

  constructor(app: App, scope: ImportScope) {
    super();
    this.#app = app;
    this.#scope = scope;
  }

  override coverage() {
    return { description: 'Every note.', selection: {} };
  }

  override async upstream(): Promise<Upstream> {
    return { kind: 'live' };
  }

  override async discover(
    ...options: Parameters<Source['discover']>
  ): Promise<Catalog> {
    this.#app.discoveries += 1;
    await this.#app.discovery();
    return super.discover(...options);
  }

  protected override async open() {
    return new AsyncDisposableStack();
  }

  override changeSignals(streams: readonly Stream[]) {
    return [
      { gauge: new NoteCount(this.#app), streams, interval: 50, timeout: 1000 },
    ];
  }

  protected override async *extract(
    { stream: { name } }: CopyConfiguration,
    state: unknown,
    _partition: unknown,
    _context: AsyncDisposable,
    signal: AbortSignal | undefined,
  ): AsyncGenerator<SourceMessage> {
    if (this.#app.broken.includes(name))
      throw new Error(`${name} is unreadable`);
    const read = this.#scope.accountIds ?? Object.keys(this.#app.notes);
    if (name === 'accounts') {
      for (const id of read) yield { stream: name, data: { id } };
      yield { type: 'STATE', stream: name, state: {} };
      return;
    }
    this.#app.reads.push({ accounts: read, from: state });
    const titles = read.flatMap((account) => this.#app.notes[account] ?? []);
    const from =
      typeof state === 'object' && state !== null && 'count' in state
        ? Number(state.count)
        : 0;
    for (const title of titles.slice(from))
      yield { stream: name, data: { title } };
    yield { type: 'STATE', stream: name, state: { count: titles.length } };
    if (this.#app.endless) await untilAborted(new Promise(() => {}), signal);
  }
}

class ArchiveSource extends Source {
  readonly identity = 'archive';
  protected readonly catalog = new Catalog([
    stream('boxes', 'id'),
    stream('letters', 'id'),
  ]);

  override coverage() {
    return { description: 'The whole archive.', selection: {} };
  }

  override async upstream(): Promise<Upstream> {
    return { kind: 'live' };
  }

  protected override async open(): Promise<AsyncDisposable> {
    throw new Error('the archive cannot be opened');
  }

  override changeSignals() {
    return [];
  }

  protected override async *extract(): AsyncGenerator<SourceMessage> {}
}

class NotesConnector extends Connector {
  readonly datedBy = null;
  protected readonly choices = [accounts(({ id }) => String(id))];
  protected readonly unscoped = [];
  protected readonly storeCopies = [];
  readonly #app: App;

  constructor(warehouse: string, name: string, app: App) {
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
      { name, title: name, group: 'own', folder: '/nonexistent' },
    );
    this.#app = app;
  }

  protected sources(scope: ImportScope): readonly [Source, ...Source[]] {
    const notes = new NotesSource(this.#app, scope);
    return this.#app.archived ? [notes, new ArchiveSource()] : [notes];
  }
}

// Hears a sync or a watch and shows nothing; skips has the imports it did not
// finish, and loaded opens once a pass committed rows, which it does together
// with their checkpoint.
class Quiet implements WatchObserver {
  readonly skips: { connector: string; why: string }[] = [];
  readonly loaded = new Latch();
  start(): void {}
  joined(): void {}
  progress(...[, { committed }]: Parameters<SyncObserver['progress']>): void {
    if (committed.count > 0) this.loaded.open();
  }
  passed(): void {}
  cleared(): void {}
  waiting(): void {}
  stopped(): void {}
  unselected(): void {}
  finish(): void {}
  interrupted(): void {}
  skipped(...[{ name }, why]: Parameters<SyncObserver['skipped']>): void {
    this.skips.push({ connector: name, why });
  }
}

// This process as the installation: the pools of the computer that Parsing
// joins are shared with the CLIs that run on this Mac, so it names the real
// helpers that read files. No test starts the launchd job.
class TestInstallation extends Installation {
  readonly grantee = Client.executable(process.execPath);

  job(args: readonly string[]): Job {
    return {
      ProgramArguments: [process.execPath, import.meta.filename, ...args],
    };
  }

  helper(name: Helper): string {
    if (name !== 'vision-worker' && name !== 'transcribe-local')
      throw new Error(`An import does not start ${name}`);
    return fileURLToPath(
      import.meta.resolve(
        name === 'vision-worker'
          ? '@eltjs/source-apple-macos/vision-worker'
          : '@eltjs/transcription-local/transcribe-local',
      ),
    );
  }
}

// The CLI's imports of two apps, notes and tasks, over a settings folder and
// a warehouse of their own, as main.ts builds them over the real ones.
async function openImports(
  apps: Readonly<Record<'notes' | 'tasks', App>>,
  signal: AbortSignal,
) {
  const stack = new AsyncDisposableStack();
  try {
    const scratch = stack.use(await new TemporaryFiles().directory('imports-'));
    const { connectionString: url } = stack.use(
      await warehouses.database({ signal }),
    );
    // The host lets agent_reader read the warehouse. A role belongs to the
    // whole server, which the tests share.
    await query(
      url,
      'DO $$ BEGIN CREATE ROLE agent_reader; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$',
    );
    const root = join(scratch.path, 'Imports');
    {
      using file = openSettingsDatabase(root);
      Settings.declaration.apply(file, { rows: 'keep' });
    }
    const installation = new TestInstallation();
    const power = stack.use(
      new FakePowerHelper(scratch.path, {
        system: 'fullWake',
        source: 'battery',
        thermal: 'nominal',
      }),
    );
    const connectors = Object.entries(apps).map(
      ([name, app]) => new NotesConnector(url, name, app),
    );
    const imports = new Imports(
      connectors,
      async () => connectors,
      root,
      {
        url,
        async declare() {
          await using sql = postgres(url, { max: 1, onnotice: () => {} });
          await warehouseDeclaration.apply(postgresSession(sql), {
            rows: 'keep',
          });
          await grantReading(postgresSession(sql), 'agent_reader');
        },
      },
      stack.use(new Parsing(root, installation, globalThis, process.env)),
      new BackgroundWatch(root, installation, globalThis, process.env),
      new PowerHelper(power.path),
      globalThis,
    );
    return {
      url,
      root,
      imports,
      [Symbol.asyncDispose]: () => stack.disposeAsync(),
    };
  } catch (error) {
    await stack.disposeAsync();
    throw error;
  }
}

// The titles of a connector's rows in the warehouse.
async function titles(url: string, connector: string): Promise<unknown[]> {
  const rows = await query(
    url,
    `SELECT title FROM marts.${connector}_notes ORDER BY title`,
  );
  return rows.map(({ title }) => title);
}

// What status says of every connector, from the warehouse of the test.
async function readStatus(imports: Imports) {
  const status = await imports.status(undefined, new AbortController().signal);
  if (status.warehouse === 'unreachable') assert.fail(status.error);
  return status.connectors;
}

// Where an import keeps its locks and its source's own files.
function folder(root: string, selection: Selection): string {
  using settings = new Settings(root);
  return settings.directory(selection);
}

// Whether found gives true within 20 seconds.
async function eventually(
  found: () => boolean | Promise<boolean>,
): Promise<boolean> {
  return (
    (await poll(async () => ((await found()) ? true : undefined), {
      interval: 50,
      signal: undefined,
      clock: globalThis,
      deadline: performance.now() + 20_000,
    })) ?? false
  );
}

const everything = (connector: string) => ({
  connector,
  scope: {},
  includeAttachments: true,
});

test('a connector that is off keeps its rows, is not synced, and goes on from its checkpoint once it is on again', async (t) => {
  const notes = new App({ home: ['groceries'], work: ['report'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  const work = {
    connector: 'notes',
    scope: { accountIds: ['work'] },
    includeAttachments: false,
  };
  await imports.select([work, everything('tasks')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  notes.notes.work?.push('review');

  imports.disable(['notes']);
  const observer = new Quiet();
  await imports.sync(undefined, observer, t.signal);
  const whileOff = {
    rows: await titles(url, 'notes'),
    reads: notes.reads.length,
  };
  const resumed = imports.enable(['notes']);
  await imports.sync(undefined, new Quiet(), t.signal);

  assert.deepEqual(whileOff, { rows: ['report'], reads: 1 });
  assert.deepEqual(observer.skips, []);
  assert.deepEqual(resumed, [work]);
  assert.deepEqual(notes.reads, [
    { accounts: ['work'], from: null },
    { accounts: ['work'], from: { count: 1 } },
  ]);
  assert.deepEqual(await titles(url, 'notes'), ['report', 'review']);
});

test('a connector set up with another scope while it is off loads that scope from the start, without the rows of the first', async (t) => {
  const notes = new App({ home: ['groceries'], work: ['report'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  const narrowed = (account: string) => ({
    ...everything('notes'),
    scope: { accountIds: [account] },
  });
  await imports.select([narrowed('work')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  imports.disable(['notes']);

  await imports.select([narrowed('home')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);

  assert.deepEqual(notes.reads.at(-1), { accounts: ['home'], from: null });
  assert.deepEqual(await titles(url, 'notes'), ['groceries']);
});

test('a selection changes only the connector it names: the others keep their selection, their rows and whether they are on', async (t) => {
  const notes = new App({ home: ['groceries'], work: ['report'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url, root } = cli;
  await imports.select([everything('notes'), everything('tasks')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  {
    // A user connector whose folder is gone since its setup.
    using settings = new Settings(root);
    settings.select([everything('gone')], {
      facts: () => ({ narrowsBy: () => false, datedBy: null }),
    });
  }
  imports.disable(['tasks']);

  await imports.select(
    [{ ...everything('notes'), scope: { accountIds: ['work'] } }],
    t.signal,
  );

  assert.deepEqual(imports.saved(), {
    enabled: [
      { ...everything('notes'), scope: { accountIds: ['work'] } },
      everything('gone'),
    ],
    disabled: [everything('tasks')],
  });
  assert.deepEqual(await titles(url, 'notes'), []);
  assert.deepEqual(await titles(url, 'tasks'), ['call']);
});

test('a connector turned off while a setup of another one runs stays off, and the setup is saved too', async (t) => {
  const notes = new App({ home: ['groceries'], work: ['report'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports } = cli;
  await imports.select([everything('notes'), everything('tasks')], t.signal);
  const narrowed = { ...everything('notes'), scope: { accountIds: ['work'] } };
  const discovery = new Latch();
  notes.discovery = () => discovery.wait();

  // The setup read the settings and clears the rows of the first selection.
  const setup = imports.select([narrowed], t.signal);
  const clearing = await eventually(() => notes.discoveries > 0);
  imports.disable(['tasks']);
  discovery.open();
  await setup;

  assert.equal(clearing, true);
  assert.deepEqual(imports.saved(), {
    enabled: [narrowed],
    disabled: [everything('tasks')],
  });
});

test('status gives the saved scope as data for a connector that is on, one that is off and one no folder holds, and null for one never set up', async (t) => {
  const notes = new App({ home: ['groceries'], work: ['report'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, root } = cli;
  const scope = { accountIds: ['work'] };
  const own = { group: 'own', excludes: [] };
  const off = { kind: 'off', kept: { kind: 'nothing' } };
  const neverSetUp = await readStatus(imports);
  {
    using settings = new Settings(root);
    settings.select([everything('gone')], {
      facts: () => ({ narrowsBy: () => false, datedBy: null }),
    });
  }
  await imports.select(
    [
      { connector: 'notes', scope, includeAttachments: false },
      { connector: 'tasks', scope, includeAttachments: true },
    ],
    t.signal,
  );
  imports.disable(['tasks', 'gone']);

  const statuses = await readStatus(imports);

  assert.deepEqual(neverSetUp[0], {
    connector: 'notes',
    title: 'notes',
    ...own,
    ...off,
    selection: null,
    scope: null,
    includeAttachments: null,
  });
  assert.deepEqual(statuses, [
    {
      connector: 'notes',
      title: 'notes',
      ...own,
      kind: 'on',
      selection: '1 account',
      scope,
      includeAttachments: false,
      state: { kind: 'waiting' },
    },
    {
      connector: 'gone',
      title: 'gone',
      ...own,
      ...off,
      selection: 'its saved selection',
      scope: {},
      includeAttachments: true,
    },
    {
      connector: 'tasks',
      title: 'tasks',
      ...own,
      ...off,
      selection: '1 account',
      scope,
      includeAttachments: true,
    },
  ]);
});

test('a watch stops the running pass of a connector that is turned off, recorded as cancelled, keeps its folder and its rows, and goes on from its checkpoint once it is on again', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url, root } = cli;
  await imports.select([everything('notes')], t.signal);
  const observer = new Quiet();
  const stop = new AbortController();
  notes.endless = true;
  const watch = imports.watch(undefined, observer, stop.signal);
  const attempts = async () => {
    const rows = await query(
      url,
      'SELECT status FROM _warehouse.sync_attempts ORDER BY id',
    );
    return rows.map(({ status }) => status);
  };
  await using _ = {
    async [Symbol.asyncDispose]() {
      stop.abort();
      await watch.catch((error: unknown) => {
        if (error !== stop.signal.reason) throw error;
      });
    },
  };
  await untilAborted(observer.loaded.wait(), t.signal);

  imports.disable(['notes']);
  await eventually(() => observer.skips.length > 0);
  const cancelled = await attempts();
  const whileOff = {
    folder: existsSync(folder(root, everything('notes'))),
    rows: await titles(url, 'notes'),
  };
  notes.endless = false;
  imports.enable(['notes']);
  const resumed = await eventually(
    async () => (await attempts()).at(-1) === 'succeeded',
  );

  assert.deepEqual(observer.skips, [{ connector: 'notes', why: 'removed' }]);
  assert.deepEqual(cancelled, ['cancelled']);
  assert.deepEqual(whileOff, { folder: true, rows: ['groceries'] });
  assert.equal(resumed, true);
  assert.deepEqual(
    notes.reads.map(({ from }) => from),
    [null, { count: 1 }],
  );
  assert.deepEqual(await titles(url, 'notes'), ['groceries']);
});

test('a watch whose connector is given another scope removes the folder of the first import and loads the new scope from the start, without the rows of the first', async (t) => {
  const notes = new App({ home: ['groceries'], work: ['report'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url, root } = cli;
  const narrowed = (account: string) => ({
    ...everything('notes'),
    scope: { accountIds: [account] },
  });
  await imports.select([narrowed('work')], t.signal);
  const stop = new AbortController();
  notes.endless = true;
  const watch = imports.watch(undefined, new Quiet(), stop.signal);
  await using _ = {
    async [Symbol.asyncDispose]() {
      stop.abort();
      await watch.catch((error: unknown) => {
        if (error !== stop.signal.reason) throw error;
      });
    },
  };
  await eventually(() => notes.reads.length > 0);
  const before = existsSync(folder(root, narrowed('work')));
  notes.endless = false;

  await imports.select([narrowed('home')], t.signal);
  const loaded = await eventually(async () =>
    (await titles(url, 'notes')).includes('groceries'),
  );

  assert.equal(before, true);
  assert.equal(loaded, true);
  assert.equal(existsSync(folder(root, narrowed('work'))), false);
  assert.deepEqual(
    notes.reads.find(({ accounts }) => accounts.includes('home')),
    { accounts: ['home'], from: null },
  );
  assert.deepEqual(await titles(url, 'notes'), ['groceries']);
});

test('a sync or a watch of a connector that is off is refused, and so is a name no connector has', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports } = cli;
  imports.enable(['notes', 'tasks']);
  imports.disable(['notes']);

  const sync = imports.sync(['notes'], new Quiet(), t.signal);
  await assert.rejects(sync, {
    message: 'notes is not enabled; run: enable notes',
  });
  const watch = imports.watch(['notes'], new Quiet(), t.signal);
  await assert.rejects(watch, {
    message: 'notes is not enabled; run: enable notes',
  });
  assert.throws(() => imports.enable(['tasks', 'nots']), {
    message: 'Unknown connector nots. The connectors are notes, tasks.',
  });
  assert.throws(() => imports.disable(['tasks', 'nots']), {
    message: 'Unknown connector nots. The connectors are notes, tasks.',
  });
  assert.deepEqual(imports.saved(), {
    enabled: [everything('tasks')],
    disabled: [everything('notes')],
  });
});

// What status says of the passes of a connector that is on.
async function syncState(imports: Imports, name = 'notes') {
  const found = (await readStatus(imports)).find(
    ({ connector }) => connector === name,
  );
  assert.strictEqual(found?.kind, 'on');
  return found.state;
}

// Starts a sync that reads app until during ended, and then stops it, as
// Ctrl-C does.
async function syncStopped(
  imports: Imports,
  app: App,
  during: () => Promise<void> = async () => {},
): Promise<void> {
  const reads = app.reads.length;
  const stop = new AbortController();
  app.endless = true;
  const sync = imports.sync(undefined, new Quiet(), stop.signal);
  const ended = assert.rejects(sync, (error) => error === stop.signal.reason);
  try {
    assert.ok(await eventually(() => app.reads.length > reads));
    await during();
  } finally {
    stop.abort();
    await ended;
    app.endless = false;
  }
}

// The stored status of each pass, oldest first.
async function storedPasses(url: string): Promise<unknown[]> {
  const rows = await query(
    url,
    'SELECT status FROM _warehouse.sync_attempts ORDER BY id',
  );
  return rows.map(({ status }) => status);
}

const january = (day: number, hour = 0) =>
  new Date(Date.UTC(2026, 0, day, hour)).toISOString();

// Records a pass of a connection that began on that day of January 2026 and,
// unless it is left running with no session, ended an hour later, what it did to
// each of its streams, and what its source answered of their upstream before it.
async function record(
  url: string,
  connection: string,
  day: number,
  status: 'succeeded' | 'failed' | 'cancelled' | 'running',
  streams: Readonly<Record<string, string>> = { notes: status },
  upstream: Upstream = { kind: 'periodic', at: new Date(january(day)) },
): Promise<void> {
  await using sql = postgres(url, { max: 1, onnotice: () => {} });
  const [attempt] = await sql<[{ readonly id: string }]>`
    INSERT INTO _warehouse.sync_attempts
      (connector, source, started_at, completed_at, status, error, failure_type)
    VALUES (${connection}, 'notes', ${january(day)},
      ${status === 'running' ? null : january(day, 1)}, ${status},
      ${status === 'failed' || status === 'cancelled' ? status : null},
      ${status === 'failed' ? 'system' : null})
    RETURNING id`;
  for (const [stream, outcome] of Object.entries(streams))
    await sql`
      INSERT INTO _warehouse.extraction_coverage
        (attempt_id, stream, target_table, sync_mode, destination_sync_mode,
         status, failures)
      VALUES (${attempt.id}, ${stream}, ${stream}, 'full_refresh',
        'overwrite', ${outcome},
        ${sql.json(outcome === 'failed' ? [{ error: `${stream} is unreadable` }] : [])})`;
  // Only a stream that loaded is current as of the pass, and its time never goes
  // back.
  if (status !== 'running')
    for (const [stream, outcome] of Object.entries(streams)) {
      const answer = checkedUpstream({
        stream,
        at: new Date(january(day)),
        upstream,
      });
      await sql`
        INSERT INTO _warehouse.stream_upstreams AS kept
          (connector, stream, current_as_of, upstream, writer_id, writer_name)
        VALUES (${connection}, ${stream},
          ${outcome === 'succeeded' ? answer.current_as_of : null},
          ${answer.upstream}, ${answer.writer_id}, ${answer.writer_name})
        ON CONFLICT (connector, stream) DO UPDATE SET
          current_as_of = GREATEST(kept.current_as_of, excluded.current_as_of),
          upstream = excluded.upstream, writer_id = excluded.writer_id,
          writer_name = excluded.writer_name`;
    }
  // As the install of a pipeline records the streams that a connection copies.
  await sql`
    INSERT INTO _warehouse.connection_streams AS copied (connector, streams)
    VALUES (${connection}, ${Object.keys(streams)})
    ON CONFLICT (connector) DO UPDATE SET streams = ARRAY(
      SELECT unnest(copied.streams) UNION SELECT unnest(excluded.streams))`;
}

test('status after a stopped pass is that of the pass before it', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  const succeeded = await syncState(imports);

  await syncStopped(imports, notes);
  await syncStopped(imports, notes);
  const stopped = await syncState(imports);

  assert.deepEqual(await storedPasses(url), [
    'succeeded',
    'cancelled',
    'cancelled',
  ]);
  assert.equal(succeeded.kind, 'synced');
  assert.deepEqual(stopped, succeeded);
});

test('status after a failed pass and a stopped one is failed, with the error and the time of the failed one', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  notes.broken = ['accounts', 'notes'];
  const loaded = await imports.sync(undefined, new Quiet(), t.signal);
  const failed = await syncState(imports);
  notes.broken = [];

  await syncStopped(imports, notes);
  const stopped = await syncState(imports);

  assert.deepEqual(await storedPasses(url), ['failed', 'cancelled']);
  assert.equal(loaded, false);
  assert.strictEqual(failed.kind, 'failed');
  assert.strictEqual(failed.cause.kind, 'every-stream');
  assert.match(failed.cause.error, /notes is unreadable/);
  assert.deepEqual(stopped, failed);
});

test('status of a connector whose passes were all stopped is waiting', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);

  await syncStopped(imports, notes);

  assert.deepEqual(await storedPasses(url), ['cancelled']);
  assert.deepEqual(await syncState(imports), { kind: 'waiting' });
});

test('status counts what a stopped pass did to a stream before the stop: a failure shows, with when it began, and a load does not change when everything loaded', async (t) => {
  const notes = new App({ home: [] });
  const tasks = new App({ home: [] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  const both = { accounts: 'succeeded', notes: 'succeeded' };
  const stopped = { ...both, notes: 'cancelled' };
  await record(url, 'notes:notes', 1, 'succeeded', both);
  await record(url, 'notes:notes', 2, 'cancelled', stopped);
  const synced = await syncState(imports);
  await record(url, 'notes:notes', 3, 'cancelled', {
    ...stopped,
    accounts: 'failed',
  });

  const failed = await syncState(imports);

  const loaded = {
    lastSuccessAt: january(1, 1),
    currency: { kind: 'as-of', at: january(1) },
  };
  assert.deepEqual(synced, { kind: 'synced', loaded });
  assert.deepEqual(failed, {
    kind: 'partial',
    loaded,
    failingSince: january(3),
    endedAt: january(3, 1),
    cause: {
      kind: 'streams',
      of: 2,
      failed: [
        {
          stream: 'accounts',
          state: 'failed',
          error: 'accounts is unreadable',
        },
      ],
    },
  });
});

test('status takes the newest pass that was not stopped of each connection of a connector, and waits for its first load while one of them never loaded', async (t) => {
  const notes = new App({ home: [] });
  const tasks = new App({ home: [] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  await record(url, 'notes:first', 1, 'failed');
  await record(url, 'notes:first', 2, 'cancelled');
  await record(url, 'notes:second', 3, 'succeeded');
  const oneStopped = await syncState(imports);
  await record(url, 'notes:first', 4, 'succeeded');
  await record(url, 'notes:third', 5, 'cancelled');

  const oneNeverLoaded = await syncState(imports);

  assert.deepEqual(oneStopped, {
    kind: 'partial',
    loaded: null,
    failingSince: january(1),
    endedAt: january(3, 1),
    cause: {
      kind: 'streams',
      of: 2,
      failed: [
        { stream: 'notes', state: 'failed', error: 'notes is unreadable' },
      ],
    },
  });
  assert.deepEqual(oneNeverLoaded, { kind: 'waiting' });
});

test('status of a connector is live, as-of once a stream of any connection is written only at times, and closed once the app of one is, at the oldest time of the streams that decide', async (t) => {
  const notes = new App({ home: [] });
  const tasks = new App({ home: [] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  const load = async (connection: string, day: number, upstream: Upstream) => {
    await record(url, connection, day, 'succeeded', undefined, upstream);
    const state = await syncState(imports);
    assert.strictEqual(state.kind, 'synced');
    return state.loaded.currency;
  };
  const periodic = (day: number): Upstream => ({
    kind: 'periodic',
    at: new Date(january(day)),
  });
  const stopped = (day: number, name: string): Upstream => ({
    kind: 'stopped',
    at: new Date(january(day)),
    writer: { id: `com.example.${name}`, name },
  });

  const currencies = [
    await load('notes:live', 1, { kind: 'live' }),
    await load('notes:saved', 9, periodic(4)),
    await load('notes:saved-before', 9, periodic(3)),
    await load('notes:closed', 9, stopped(7, 'Later')),
    await load('notes:closed-before', 9, stopped(6, 'Earlier')),
  ];

  assert.deepEqual(currencies, [
    { kind: 'live' },
    { kind: 'as-of', at: january(4) },
    { kind: 'as-of', at: january(3) },
    {
      kind: 'closed',
      at: january(7),
      app: 'Later',
      bundle: 'com.example.Later',
    },
    {
      kind: 'closed',
      at: january(6),
      app: 'Earlier',
      bundle: 'com.example.Earlier',
    },
  ]);
});

test('status of a pass whose session ended is failed at once, also when a newer pass was stopped, and of a pass that lives is syncing', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  const seen: Awaited<ReturnType<typeof syncState>>[] = [];
  const stored: unknown[][] = [];
  const look = async () => {
    seen.push(await syncState(imports));
    stored.push(await storedPasses(url));
  };

  await syncStopped(imports, notes, async () => {
    await look();
    await query(
      url,
      `SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity
        WHERE datname = current_database() AND application_name = 'elt-sync-history'`,
    );
    await look();
    await record(url, 'notes:notes', 1, 'cancelled');
    await look();
  });
  await syncStopped(imports, notes, async () => {
    await record(url, 'notes:notes', 2, 'cancelled');
    await look();
  });

  assert.deepEqual(stored.slice(0, 3), [
    ['running'],
    ['running'],
    ['running', 'cancelled'],
  ]);
  assert.deepEqual(
    seen.map(({ kind }) => kind),
    ['syncing', 'failed', 'failed', 'syncing'],
  );
  const [, ended, underStopped] = seen;
  assert.strictEqual(ended?.kind, 'failed');
  assert.strictEqual(ended.cause.kind, 'every-stream');
  assert.match(ended.cause.error, /session running this pass ended/);
  assert.deepEqual(underStopped, ended);
});

test('status names each stream of a connection that failed as a whole, with its error, beside the streams that failed in another connection', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports } = cli;
  await imports.select([everything('notes')], t.signal);
  notes.archived = true;
  notes.broken = ['notes'];

  await imports.sync(undefined, new Quiet(), t.signal);

  const state = await syncState(imports);
  assert.strictEqual(state.kind, 'partial');
  assert.deepEqual(state.cause, {
    kind: 'streams',
    of: 4,
    failed: [
      {
        stream: 'boxes',
        state: 'failed',
        error: 'the archive cannot be opened',
      },
      {
        stream: 'letters',
        state: 'failed',
        error: 'the archive cannot be opened',
      },
      { stream: 'notes', state: 'failed', error: 'notes is unreadable' },
    ],
  });
});

test('status of a connector whose streams all changed since its newest pass failed is failed with the error of that pass', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  await record(url, 'notes:notes', 1, 'failed', { pages: 'failed' });

  await syncStopped(imports, notes);

  const state = await syncState(imports);
  assert.strictEqual(state.kind, 'failed');
  assert.strictEqual(state.endedAt, january(1, 1));
  assert.strictEqual(state.failingSince, january(1));
  assert.deepEqual(state.cause, { kind: 'connection', error: 'failed' });
});

test('status of a connector that cannot connect, or whose folder is gone, is failed with why, and keeps what loaded before and when', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, root, url } = cli;
  await imports.select([everything('notes')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  await record(url, 'gone:gone', 1, 'succeeded');
  const synced = await syncState(imports);
  {
    using settings = new Settings(root);
    settings.select([everything('notes'), everything('gone')], {
      facts: () => ({ narrowsBy: () => false, datedBy: null }),
    });
    settings.saveConnectionFailure(everything('notes'), 'access was denied');
  }

  const refused = await syncState(imports);
  const gone = await syncState(imports, 'gone');

  assert.strictEqual(synced.kind, 'synced');
  assert.strictEqual(refused.kind, 'failed');
  assert.deepEqual(refused.loaded, synced.loaded);
  assert.deepEqual(refused.cause, {
    kind: 'not-connected',
    error: 'access was denied',
  });
  assert.strictEqual(gone.kind, 'failed');
  assert.strictEqual(gone.cause.kind, 'not-connected');
  assert.match(gone.cause.error, /gone/);
  assert.deepEqual(gone.loaded, {
    lastSuccessAt: january(1, 1),
    currency: { kind: 'as-of', at: january(1) },
  });
});
