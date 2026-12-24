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

  override async currentAsOf() {
    return null;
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

  protected sources(scope: ImportScope) {
    return [new NotesSource(this.#app, scope)] as const;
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
  const idle = {
    completedAt: null,
    lastSuccessAt: null,
    currentAsOf: null,
    error: null,
    streams: [],
  };
  const group = 'own';
  const kept = { kind: 'nothing' };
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
    group,
    kept,
    enabled: false,
    selection: null,
    scope: null,
    includeAttachments: null,
    state: null,
    ...idle,
  });
  assert.deepEqual(statuses, [
    {
      connector: 'notes',
      title: 'notes',
      group,
      enabled: true,
      selection: '1 account',
      scope,
      includeAttachments: false,
      state: 'never',
      ...idle,
    },
    {
      connector: 'gone',
      title: 'gone',
      group,
      kept,
      enabled: false,
      selection: 'its saved selection',
      scope: {},
      includeAttachments: true,
      state: null,
      ...idle,
    },
    {
      connector: 'tasks',
      title: 'tasks',
      group,
      kept,
      enabled: false,
      selection: '1 account',
      scope,
      includeAttachments: true,
      state: null,
      ...idle,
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

// What status says of the notes connector's passes.
async function notesStatus(imports: Imports) {
  const notes = (await readStatus(imports)).find(
    ({ connector }) => connector === 'notes',
  );
  assert.ok(notes);
  const { state, completedAt, lastSuccessAt, currentAsOf, error, streams } =
    notes;
  return { state, completedAt, lastSuccessAt, currentAsOf, error, streams };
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
// unless it is left running with no session, ended an hour later, and what it
// did to each of its streams.
async function record(
  url: string,
  connection: string,
  day: number,
  status: 'succeeded' | 'failed' | 'cancelled' | 'running',
  streams: Readonly<Record<string, string>> = { notes: status },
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
  // As the install of a pipeline records the streams that a connection copies.
  await sql`
    INSERT INTO _warehouse.connection_streams AS copied (connector, streams)
    VALUES (${connection}, ${Object.keys(streams)})
    ON CONFLICT (connector) DO UPDATE SET streams = ARRAY(
      SELECT unnest(copied.streams) UNION SELECT unnest(excluded.streams))`;
}

test('status after a stopped pass is that of the pass before it, for the connector and each stream', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  const succeeded = await notesStatus(imports);

  await syncStopped(imports, notes);
  await syncStopped(imports, notes);
  const stopped = await notesStatus(imports);

  assert.deepEqual(await storedPasses(url), [
    'succeeded',
    'cancelled',
    'cancelled',
  ]);
  assert.equal(succeeded.state, 'succeeded');
  assert.notEqual(succeeded.completedAt, null);
  assert.deepEqual(
    succeeded.streams.map(({ stream, state }) => ({ stream, state })),
    [
      { stream: 'accounts', state: 'succeeded' },
      { stream: 'notes', state: 'succeeded' },
    ],
  );
  assert.deepEqual(stopped, succeeded);
});

test('status after a failed pass and a stopped one is failed, with the error and the times of the failed one', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  notes.broken = ['accounts', 'notes'];
  const loaded = await imports.sync(undefined, new Quiet(), t.signal);
  const failed = await notesStatus(imports);
  notes.broken = [];

  await syncStopped(imports, notes);
  const stopped = await notesStatus(imports);

  assert.deepEqual(await storedPasses(url), ['failed', 'cancelled']);
  assert.equal(loaded, false);
  assert.equal(failed.state, 'failed');
  assert.match(String(failed.error), /notes is unreadable/);
  assert.deepEqual(stopped, failed);
});

test('status of a connector whose passes were all stopped is never, and so is each of its streams', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  const none = { lastSuccessAt: null, currentAsOf: null };

  await syncStopped(imports, notes);

  assert.deepEqual(await storedPasses(url), ['cancelled']);
  assert.deepEqual(await notesStatus(imports), {
    state: 'never',
    completedAt: null,
    ...none,
    error: null,
    streams: [
      { stream: 'accounts', state: 'never', ...none },
      { stream: 'notes', state: 'never', ...none },
    ],
  });
});

test('status counts what a stopped pass did to a stream before the stop: a load moves its last success, a failure shows', async (t) => {
  const notes = new App({ home: [] });
  const tasks = new App({ home: [] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  const both = { accounts: 'succeeded', notes: 'succeeded' };
  const stopped = { ...both, notes: 'cancelled' };
  await record(url, 'notes:notes', 1, 'succeeded', both);
  await record(url, 'notes:notes', 2, 'cancelled', stopped);
  const loaded = await notesStatus(imports);
  await record(url, 'notes:notes', 3, 'cancelled', {
    ...stopped,
    accounts: 'failed',
  });

  const failed = await notesStatus(imports);

  const times = {
    completedAt: january(1, 1),
    lastSuccessAt: january(1, 1),
    currentAsOf: january(1),
  };
  const accounts = {
    stream: 'accounts',
    state: 'succeeded',
    lastSuccessAt: january(2, 1),
    currentAsOf: january(2),
  };
  const first = {
    stream: 'notes',
    state: 'succeeded',
    lastSuccessAt: january(1, 1),
    currentAsOf: january(1),
  };
  assert.deepEqual(loaded, {
    state: 'succeeded',
    ...times,
    error: null,
    streams: [accounts, first],
  });
  assert.deepEqual(failed, {
    state: 'partial',
    ...times,
    error: 'accounts: accounts is unreadable',
    streams: [{ ...accounts, state: 'failed' }, first],
  });
});

test('status takes the newest pass that was not stopped of each connection of a connector, and has no last success while one of them never loaded', async (t) => {
  const notes = new App({ home: [] });
  const tasks = new App({ home: [] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  await record(url, 'notes:first', 1, 'failed');
  await record(url, 'notes:first', 2, 'cancelled');
  await record(url, 'notes:second', 3, 'succeeded');
  const oneStopped = await notesStatus(imports);
  await record(url, 'notes:first', 4, 'succeeded');
  await record(url, 'notes:third', 5, 'cancelled');

  const oneNeverLoaded = await notesStatus(imports);

  assert.equal(oneStopped.state, 'partial');
  assert.equal(oneStopped.completedAt, january(3, 1));
  assert.equal(oneNeverLoaded.state, 'succeeded');
  assert.equal(oneNeverLoaded.completedAt, january(4, 1));
  assert.equal(oneNeverLoaded.lastSuccessAt, null);
  assert.equal(oneNeverLoaded.currentAsOf, null);
});

test('status of a pass whose session ended is failed at once, also when a newer pass was stopped, and of a pass that lives is running', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  const seen: Awaited<ReturnType<typeof notesStatus>>[] = [];
  const stored: unknown[][] = [];
  const look = async () => {
    seen.push(await notesStatus(imports));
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
    seen.map(({ state }) => state),
    ['running', 'failed', 'failed', 'running'],
  );
  const [, ended, underStopped] = seen;
  assert.match(String(ended?.error), /session running this pass ended/);
  assert.notEqual(ended?.completedAt, null);
  assert.deepEqual(underStopped, ended);
});

test('status of a connector that cannot connect, or whose folder is gone, is failed with why, and keeps what loaded before and when', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, root, url } = cli;
  await imports.select([everything('notes')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  await record(url, 'gone:gone', 1, 'succeeded');
  const { state, ...loaded } = await notesStatus(imports);
  {
    using settings = new Settings(root);
    settings.select([everything('notes'), everything('gone')], {
      facts: () => ({ narrowsBy: () => false, datedBy: null }),
    });
    settings.saveConnectionFailure(everything('notes'), 'access was denied');
  }

  const refused = await notesStatus(imports);
  const gone = (await readStatus(imports)).find(
    ({ connector }) => connector === 'gone',
  );

  assert.equal(state, 'succeeded');
  assert.notEqual(loaded.lastSuccessAt, null);
  assert.notEqual(refused.completedAt, null);
  assert.deepEqual(refused, {
    ...loaded,
    state: 'failed',
    completedAt: refused.completedAt,
    error: 'access was denied',
  });
  assert.equal(gone?.state, 'failed');
  assert.match(String(gone.error), /gone/);
  assert.equal(gone.completedAt, null);
  assert.equal(gone.lastSuccessAt, january(1, 1));
  assert.equal(gone.currentAsOf, january(1));
  assert.deepEqual(gone.streams, [
    {
      stream: 'notes',
      state: 'succeeded',
      lastSuccessAt: january(1, 1),
      currentAsOf: january(1),
    },
  ]);
});
