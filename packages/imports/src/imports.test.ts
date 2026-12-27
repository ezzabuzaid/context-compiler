import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { readdir, writeFile } from 'node:fs/promises';
import { type Socket, connect, createServer } from 'node:net';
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
  Pipeline,
  Source,
  type SourceMessage,
  Stream,
  type Upstream,
  checkedUpstream,
} from '@eltjs/elt';
import {
  PostgresSyncHistory,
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
import type { ConnectorStatus } from './lines/connectors.ts';
import type { Reread, StatusLine } from './lines/status-line.ts';
import { Parsing } from './parsing.ts';
import type { PassSummary } from './sync.ts';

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
  // The folder of the documents that the app keeps too, whose files an import
  // copies.
  documents: string | undefined;
  // A stream that a second source of the connector gives too, with one row.
  extra: string | undefined;
  // The accounts that the source refuses to read, as a site refuses an address
  // that is no URL.
  refused: readonly string[] = [];
  // Whether it runs, as its source answers it.
  upstream: Upstream = { kind: 'live' };
  // Whether the connector ships with the host.
  shipped = false;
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
    for (const account of scope.accountIds ?? [])
      if (app.refused.includes(account))
        throw new TypeError(`${account} is not an account`);
    this.#app = app;
    this.#scope = scope;
  }

  override coverage() {
    return { description: 'Every note.', selection: {} };
  }

  override async upstream(): Promise<Upstream> {
    return this.#app.upstream;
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

// A stream with one row.
class RowSource extends Source {
  readonly identity = 'row';
  protected readonly catalog: Catalog;

  constructor(name: string) {
    super();
    this.catalog = new Catalog([stream(name, 'title')]);
  }

  override coverage() {
    return { description: 'One row.', selection: {} };
  }

  override async upstream(): Promise<Upstream> {
    return { kind: 'live' };
  }

  protected override async open() {
    return new AsyncDisposableStack();
  }

  override changeSignals() {
    return [];
  }

  protected override async *extract({
    stream: { name },
  }: CopyConfiguration): AsyncGenerator<SourceMessage> {
    yield { stream: name, data: { title: 'extra' } };
    yield { type: 'STATE', stream: name, state: {} };
  }
}

// One record per file of a folder, with the file for an import that copies it.
class DocumentsSource extends Source {
  readonly identity = 'documents';
  protected readonly catalog = new Catalog([
    new Stream({
      name: 'documents',
      jsonSchema: {
        type: 'object',
        description: 'One of the documents.',
        properties: { name: { type: 'string', description: 'Its file.' } },
        required: ['name'],
      },
      primaryKey: ['name'],
      supportedSyncModes: ['incremental'],
      supportsFileTransfer: true,
      sourceDefinedCursor: true,
    }),
  ]);
  readonly #folder: string;

  constructor(folder: string) {
    super();
    this.#folder = folder;
  }

  override coverage() {
    return { description: 'Every document.', selection: {} };
  }

  override async upstream(): Promise<Upstream> {
    return { kind: 'live' };
  }

  protected override async open() {
    return new AsyncDisposableStack();
  }

  override changeSignals() {
    return [];
  }

  protected override async *extract({
    fileReads,
  }: CopyConfiguration): AsyncGenerator<SourceMessage> {
    for (const name of await readdir(this.#folder))
      yield {
        stream: 'documents',
        data: { name },
        ...(fileReads.length === 0 ? {} : { file: join(this.#folder, name) }),
      };
    yield { type: 'STATE', stream: 'documents', state: {} };
  }
}

class NotesConnector extends Connector {
  readonly datedBy = 'date written';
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
      {
        name,
        title: name,
        group: app.shipped ? 'apps' : 'own',
        folder: '/nonexistent',
      },
    );
    this.#app = app;
  }

  protected sources(scope: ImportScope): readonly [Source, ...Source[]] {
    const { archived, documents, extra } = this.#app;
    return [
      new NotesSource(this.#app, scope),
      ...(archived ? [new ArchiveSource()] : []),
      ...(documents === undefined ? [] : [new DocumentsSource(documents)]),
      ...(extra === undefined ? [] : [new RowSource(extra)]),
    ];
  }
}

// Hears a sync or a watch and shows nothing. skips has the imports it did not
// finish, and passes how each one that it ran ended. loaded opens once a pass
// committed rows, which it does together with their checkpoint.
class Quiet implements WatchObserver {
  readonly skips: { connector: string; why: string }[] = [];
  readonly passes: PassSummary[] = [];
  readonly loaded = new Latch();
  start(): void {}
  joined(): void {}
  progress(...[, { committed }]: Parameters<SyncObserver['progress']>): void {
    if (committed.count > 0) this.loaded.open();
  }
  passed(...[, summary]: Parameters<WatchObserver['passed']>): void {
    this.passes.push(summary);
  }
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

// The way to a warehouse, which a test closes, as a network that drops does.
class Link implements AsyncDisposable {
  readonly #to: URL;
  readonly #sockets = new Set<Socket>();
  readonly #server = createServer((near) => {
    const far = connect(Number(this.#to.port), this.#to.hostname);
    for (const socket of [near, far]) {
      this.#sockets.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => {
        this.#sockets.delete(socket);
        near.destroy();
        far.destroy();
      });
    }
    near.pipe(far).pipe(near);
  });

  constructor(to: string) {
    this.#to = new URL(to);
  }

  // The warehouse's URL through this link.
  async listen(): Promise<string> {
    await this.reopen(0);
    const address = this.#server.address();
    if (address === null || typeof address === 'string')
      throw new TypeError('A server on a port has an address');
    const through = new URL(this.#to);
    through.hostname = '127.0.0.1';
    through.port = String(address.port);
    return through.href;
  }

  // Ends each connection, and takes none.
  async close(): Promise<void> {
    this.#server.close();
    for (const socket of this.#sockets) socket.destroy();
    await once(this.#server, 'close');
  }

  async reopen(port: number): Promise<void> {
    this.#server.listen(port, '127.0.0.1');
    await once(this.#server, 'listening');
  }

  async [Symbol.asyncDispose](): Promise<void> {
    if (this.#server.listening) await this.close();
  }
}

// The CLI's imports of some apps, such as notes and tasks, over a settings
// folder and a warehouse of their own, as main.ts builds them over the real
// ones. The connectors reach the warehouse through link; status does not.
async function openImports(
  apps: Readonly<Record<string, App>>,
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
    const link = stack.use(new Link(url));
    const linked = await link.listen();
    const connectors = Object.entries(apps).map(
      ([name, app]) => new NotesConnector(linked, name, app),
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
      link: {
        close: () => link.close(),
        reopen: () => link.reopen(Number(new URL(linked).port)),
      },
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

// Notes narrowed to one account.
const narrowed = (account: string) => ({
  ...everything('notes'),
  scope: { accountIds: [account] },
});

// A connector that can be narrowed by all that a scope has.
const anything = { narrowsBy: () => true, datedBy: 'date written' };

// Stops a watch and waits for its end once disposed.
function stopped(watch: Promise<void>, stop: AbortController) {
  return {
    async [Symbol.asyncDispose]() {
      stop.abort();
      await watch.catch((error: unknown) => {
        if (error !== stop.signal.reason) throw error;
      });
    },
  };
}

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
  const discovery = new Latch();
  notes.discovery = () => discovery.wait();

  // The setup read the settings and clears the rows of the first selection.
  const setup = imports.select([narrowed('work')], t.signal);
  const clearing = await eventually(() => notes.discoveries > 0);
  imports.disable(['tasks']);
  discovery.open();
  await setup;

  assert.equal(clearing, true);
  assert.deepEqual(imports.saved(), {
    enabled: [narrowed('work')],
    disabled: [everything('tasks')],
  });
});

test('status gives what each connector can be narrowed by, and its narrowing when it is on, off or no folder holds it, and null when it was never set up', async (t) => {
  const notes = new App({ home: ['groceries'], work: ['report'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, root } = cli;
  const scope = {
    accountIds: ['work', 'home'],
    startAt: new Date('2026-03-01T00:00').toISOString(),
    endAt: new Date('2026-04-01T00:00').toISOString(),
  };
  const narrowing = {
    accountIds: ['home', 'work'],
    collectionIds: null,
    since: '2026-03-01',
    until: '2026-03-31',
    attachments: true,
  };
  const own = {
    group: 'own',
    excludes: [],
    narrowable: {
      lists: [{ scope: 'accountIds', title: 'accounts', none: 'everything' }],
      datedBy: 'date written',
      storesFiles: false,
    },
  };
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
    narrowing: null,
  });
  assert.deepEqual(statuses, [
    {
      connector: 'notes',
      title: 'notes',
      ...own,
      kind: 'on',
      narrowing: { ...narrowing, attachments: false },
      state: { kind: 'waiting', for: 'first-sync' },
    },
    {
      connector: 'gone',
      title: 'gone',
      group: 'own',
      excludes: [],
      ...off,
      narrowable: { lists: [], datedBy: null, storesFiles: false },
      narrowing: {
        accountIds: null,
        collectionIds: null,
        since: null,
        until: null,
        attachments: true,
      },
    },
    {
      connector: 'tasks',
      title: 'tasks',
      ...own,
      ...off,
      narrowing,
    },
  ]);
});

test('status waits for no connector of the user that never names its streams, and gives what a shipped one can be narrowed by', async (t) => {
  await using documents = await new TemporaryFiles().directory('documents-');
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  notes.shipped = true;
  notes.documents = documents.path;
  tasks.discovery = () => new Promise(() => {});
  await using cli = await openImports({ notes, tasks }, t.signal);

  const statuses = await readStatus(cli.imports);

  const known = {
    lists: [{ scope: 'accountIds', title: 'accounts', none: 'everything' }],
    datedBy: 'date written',
  };
  assert.deepEqual(
    statuses.map(({ connector, narrowable }) => [connector, narrowable]),
    [
      ['notes', { ...known, storesFiles: true }],
      ['tasks', { ...known, storesFiles: false }],
    ],
  );
});

test('a status that is followed gives a connector again once it is known that it stores files', async (t) => {
  await using documents = await new TemporaryFiles().directory('documents-');
  const notes = new App({ home: ['groceries'] });
  const discovery = new Latch();
  notes.documents = documents.path;
  notes.discovery = () => discovery.wait();
  await using cli = await openImports({ notes }, t.signal);
  const files: boolean[] = [];

  for await (const line of cli.imports.follow([], t.signal)) {
    files.push(...storesFiles(line));
    if (files.length === 1) discovery.open();
    if (files.length === 2) break;
  }

  assert.deepEqual(files, [false, true]);
});

// What a line says of each connector that it gives.
function storesFiles(line: StatusLine): boolean[] {
  if (line.type === 'connector') return [line.status.narrowable.storesFiles];
  return line.type === 'snapshot'
    ? line.connectors.map(({ narrowable }) => narrowable.storesFiles)
    : [];
}

test('a status that is followed says apart from the passes of a sync that the app of the connector was closed, and gives the connector so', async (t) => {
  const notes = new App({ home: ['groceries'] });
  await using cli = await openImports({ notes }, t.signal);
  const { imports } = cli;
  await imports.select([everything('notes')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  notes.upstream = {
    kind: 'stopped',
    at: new Date('2026-12-26T10:00:00.000Z'),
    writer: { id: 'com.example.Notes', name: 'Notes' },
  };
  const bookmarks: Reread[] = [];
  let sync: Promise<unknown> | undefined;
  let shown: ConnectorStatus | undefined;

  for await (const line of imports.follow([], t.signal)) {
    if (line.type === 'connector') shown = line.status;
    if (line.type !== 'bookmark') continue;
    if (line.read.kind === 'everything')
      sync = imports.sync(undefined, new Quiet(), t.signal);
    if (line.read.kind !== 'progress') bookmarks.push(line.read);
    if (bookmarks.length === 4) break;
  }
  await sync;

  assert.deepEqual(bookmarks, [
    { kind: 'everything' },
    { kind: 'pass', connector: 'notes' },
    { kind: 'pass', connector: 'notes' },
    { kind: 'upstream', connector: 'notes' },
  ]);
  assert.strictEqual(shown?.kind, 'on');
  assert.strictEqual(shown.state.kind, 'synced');
  assert.equal(shown.state.loaded.currency.kind, 'closed');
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
  await imports.select([narrowed('work')], t.signal);
  const stop = new AbortController();
  notes.endless = true;
  const observer = new Quiet();
  const watch = imports.watch(undefined, observer, stop.signal);
  await using _ = {
    async [Symbol.asyncDispose]() {
      stop.abort();
      await watch.catch((error: unknown) => {
        if (error !== stop.signal.reason) throw error;
      });
    },
  };
  await untilAborted(observer.loaded.wait(), t.signal);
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

test('a watch loads a new selection by itself, without the rows of the first and with no change of the app, also when the setup ended once it saved', async (t) => {
  const notes = new App({ home: ['groceries'], work: ['report'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url, root } = cli;
  await imports.select([narrowed('work')], t.signal);
  const stop = new AbortController();
  const watch = imports.watch(undefined, new Quiet(), stop.signal);
  await using _ = stopped(watch, stop);
  const first = await eventually(
    async () => (await syncState(imports)).kind === 'synced',
  );

  {
    using settings = new Settings(root);
    settings.select([narrowed('home')], { facts: () => anything });
  }
  const loaded = await eventually(
    async () => (await syncState(imports)).kind === 'synced',
  );

  assert.deepEqual([first, loaded], [true, true]);
  assert.deepEqual(notes.reads.at(-1), { accounts: ['home'], from: null });
  assert.deepEqual(await titles(url, 'notes'), ['groceries']);
  assert.equal(existsSync(folder(root, narrowed('work'))), false);
});

test('a watch that could not clear the first selection shows why once, loads nothing of the new one, and tries again by itself while another connector loads', async (t) => {
  const notes = new App({ home: ['groceries'], work: ['report'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url, root } = cli;
  await imports.select([narrowed('work'), everything('tasks')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  {
    using settings = new Settings(root);
    settings.select([narrowed('home')], { facts: () => anything });
  }
  notes.discovery = async () => {
    throw new Error('the streams are unreadable');
  };
  const observer = new Quiet();
  const stop = new AbortController();
  const watch = imports.watch(undefined, observer, stop.signal);
  await using _ = stopped(watch, stop);
  await eventually(() =>
    ['notes', 'tasks'].every((name) =>
      observer.passes.some(({ connector }) => connector === name),
    ),
  );
  const uncleared = await syncState(imports);
  const readsUncleared = notes.reads.length;
  const shownUncleared = observer.passes.filter(
    ({ connector }) => connector === 'notes',
  );

  notes.discovery = async () => {};
  tasks.notes.home?.push('visit');
  const loaded = await eventually(
    async () => (await syncState(imports)).kind === 'synced',
  );

  assert.strictEqual(uncleared.kind, 'failed');
  assert.equal(uncleared.loaded, null);
  assert.strictEqual(uncleared.cause.kind, 'not-connected');
  assert.match(uncleared.cause.error, /the streams are unreadable/);
  assert.equal(readsUncleared, 1);
  assert.deepEqual(
    shownUncleared.map(({ status }) => status),
    ['failed'],
  );
  assert.equal(loaded, true);
  assert.deepEqual(await titles(url, 'notes'), ['groceries']);
});

test('a watch of one connector whose warehouse goes away during the clear loads the new selection once it is back, with no change of the app or the settings', async (t) => {
  const notes = new App({ home: ['groceries'], work: ['report'] });
  await using cli = await openImports({ notes }, t.signal);
  const { imports, url, link, root } = cli;
  await imports.select([everything('notes')], t.signal);
  const observer = new Quiet();
  const stop = new AbortController();
  const watch = imports.watch(undefined, observer, stop.signal);
  await using _ = stopped(watch, stop);
  const first = await eventually(
    async () => (await syncState(imports)).kind === 'synced',
  );

  notes.discovery = () => link.close();
  {
    using settings = new Settings(root);
    settings.select([narrowed('home')], { facts: () => anything });
  }
  await eventually(() =>
    observer.passes.some(({ status }) => status === 'failed'),
  );
  const away = await syncState(imports);
  const kept = await titles(url, 'notes');
  notes.discovery = async () => {};
  await link.reopen();
  const loaded = await eventually(
    async () => (await syncState(imports)).kind === 'synced',
  );

  assert.deepEqual([first, loaded], [true, true]);
  assert.strictEqual(away.kind, 'failed');
  assert.strictEqual(away.cause.kind, 'not-connected');
  assert.match(away.cause.error, /could not be cleared/);
  assert.deepEqual(kept, ['groceries', 'report']);
  assert.deepEqual(await titles(url, 'notes'), ['groceries']);
});

test('a deletion that was cut short while its connector is off is finished by the watch that runs, and the other connector keeps its rows', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url, link } = cli;
  await imports.select([everything('notes'), everything('tasks')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  imports.disable(['notes']);
  const stop = new AbortController();
  const watch = imports.watch(undefined, new Quiet(), stop.signal);
  await using _ = stopped(watch, stop);

  await link.close();
  await assert.rejects(imports.deleteData('notes', t.signal), {
    code: 'ECONNREFUSED',
  });
  const cut = await titles(url, 'notes');
  await link.reopen();
  const deleted = await eventually(
    async () => (await titles(url, 'notes')).length === 0,
  );

  assert.deepEqual(cut, ['groceries']);
  assert.equal(deleted, true);
  assert.deepEqual(await titles(url, 'tasks'), ['call']);
  assert.deepEqual(imports.saved().disabled, [everything('notes')]);
});

test('a sync finishes a deletion that was cut short, also when no connector is on, and fails while it cannot', async (t) => {
  const notes = new App({ home: ['groceries'] });
  await using cli = await openImports({ notes }, t.signal);
  const { imports, url, link } = cli;
  await imports.select([everything('notes')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  imports.disable(['notes']);
  await link.close();
  await assert.rejects(imports.deleteData('notes', t.signal), {
    code: 'ECONNREFUSED',
  });
  const observer = new Quiet();

  const failed = await imports.sync(undefined, observer, t.signal);
  const kept = await titles(url, 'notes');
  await link.reopen();
  const finished = await imports.sync(undefined, new Quiet(), t.signal);

  assert.equal(failed, false);
  assert.deepEqual(
    observer.passes.map(({ connector, status }) => [connector, status]),
    [['notes', 'failed']],
  );
  assert.deepEqual(kept, ['groceries']);
  assert.equal(finished, true);
  assert.deepEqual(await titles(url, 'notes'), []);
});

test('a selection that the source refuses is replaced by a right one, which loads, and its data can be deleted', async (t) => {
  const notes = new App({ home: ['groceries'] });
  notes.refused = ['autos'];
  await using cli = await openImports({ notes }, t.signal);
  const { imports, url } = cli;
  await imports.select([narrowed('autos')], t.signal);
  const refused = await imports.sync(undefined, new Quiet(), t.signal);

  const uncleared = await imports.select([narrowed('home')], t.signal);
  const loaded = await imports.sync(undefined, new Quiet(), t.signal);
  const rows = await titles(url, 'notes');
  await imports.select([narrowed('autos')], t.signal);
  imports.disable(['notes']);
  await imports.deleteData('notes', t.signal);

  assert.equal(refused, false);
  assert.deepEqual(uncleared, []);
  assert.equal(loaded, true);
  assert.deepEqual(rows, ['groceries']);
  assert.deepEqual(await titles(url, 'notes'), []);
});

test('a deletion passes over a table that another connector fills, and its count leaves it out', async (t) => {
  // Its stream and the notes of notes-x both give the view notes_x_notes.
  const notes = new App({ home: ['groceries'] });
  notes.extra = 'xNotes';
  const other = new App({ home: ['shared'] });
  await using cli = await openImports({ notes, 'notes-x': other }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  await imports.select([everything('notes-x')], t.signal);
  await imports.sync(['notes-x'], new Quiet(), t.signal);
  const own = () => query(url, 'SELECT id FROM marts.notes_x_accounts');
  const loaded = await own();
  imports.disable(['notes-x']);

  const counted = await imports.countRows('notes-x', t.signal);
  const deleted = await imports.deleteData('notes-x', t.signal);

  assert.deepEqual(loaded, [{ id: 'home' }]);
  assert.deepEqual([counted, deleted], [1, 1]);
  assert.deepEqual(await own(), []);
  assert.deepEqual(await titles(url, 'notes_x'), ['extra']);
});

test('two setups at once leave only the rows of the selection that was saved last', async (t) => {
  const notes = new App({ home: ['groceries'], work: ['report'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  const discovery = new Latch();
  const before = notes.discoveries;
  notes.discovery = () => discovery.wait();

  const first = imports.select([narrowed('home')], t.signal);
  const clearing = await eventually(() => notes.discoveries > before);
  const second = imports.select([narrowed('work')], t.signal);
  const sync = imports.sync(undefined, new Quiet(), t.signal);
  discovery.open();
  await Promise.all([first, second, sync]);

  assert.equal(clearing, true);
  assert.deepEqual(imports.saved().enabled, [narrowed('work')]);
  assert.deepEqual(await titles(url, 'notes'), ['report']);
});

test('a setup that cannot clear the first selection saves the new one, status says why, and only a sync that clears it loads', async (t) => {
  const notes = new App({ home: ['groceries'], work: ['report'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  notes.discovery = async () => {
    throw new Error('the streams are unreadable');
  };

  const given = await imports.select([narrowed('home')], t.signal);
  const saved = imports.saved().enabled;
  const uncleared = await syncState(imports);
  const failed = await imports.sync(undefined, new Quiet(), t.signal);
  const kept = await titles(url, 'notes');
  notes.discovery = async () => {};
  const loaded = await imports.sync(undefined, new Quiet(), t.signal);

  assert.deepEqual(saved, [narrowed('home')]);
  assert.strictEqual(uncleared.kind, 'failed');
  assert.strictEqual(uncleared.cause.kind, 'not-connected');
  assert.match(uncleared.cause.error, /the streams are unreadable/);
  assert.deepEqual(
    given.map(({ connector, error }) => [connector, error.message]),
    [['notes', uncleared.cause.error]],
  );
  assert.equal(failed, false);
  assert.deepEqual(kept, ['groceries', 'report']);
  assert.equal(loaded, true);
  assert.deepEqual(await titles(url, 'notes'), ['groceries']);
  assert.equal((await syncState(imports)).kind, 'synced');
});

test('status waits for the new selection until a pass of it ends, and for the first sync while nothing ever loaded and after a deletion', async (t) => {
  const notes = new App({ home: ['groceries'], work: ['report'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports } = cli;
  await imports.select([everything('notes')], t.signal);
  await imports.select([narrowed('work')], t.signal);
  const neverLoaded = await syncState(imports);
  await imports.sync(undefined, new Quiet(), t.signal);

  await imports.select([narrowed('home')], t.signal);
  const replaced = await syncState(imports);
  await imports.sync(undefined, new Quiet(), t.signal);
  const synced = await syncState(imports);
  imports.disable(['notes']);
  await imports.deleteData('notes', t.signal);
  imports.enable(['notes']);
  const deleted = await syncState(imports);

  assert.deepEqual(neverLoaded, { kind: 'waiting', for: 'first-sync' });
  assert.deepEqual(replaced, { kind: 'waiting', for: 'new-selection' });
  assert.equal(synced.kind, 'synced');
  assert.deepEqual(deleted, { kind: 'waiting', for: 'first-sync' });
});

test('a failure of the first selection says nothing of the new one', async (t) => {
  const notes = new App({ home: ['groceries'], work: ['report'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports } = cli;
  await imports.select([everything('notes')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  notes.broken = ['accounts'];
  await imports.sync(undefined, new Quiet(), t.signal);
  const before = await syncState(imports);

  await imports.select([narrowed('home')], t.signal);
  const replaced = await syncState(imports);
  await imports.sync(undefined, new Quiet(), t.signal);
  const again = await syncState(imports);

  assert.strictEqual(before.kind, 'partial');
  assert.deepEqual(replaced, { kind: 'waiting', for: 'new-selection' });
  assert.strictEqual(again.kind, 'partial');
  assert.equal(again.loaded, null);
  assert.ok(again.failingSince > before.endedAt);
});

test('the data of a connector that is off is counted and deleted, its selection stays, and it loads from the start once it is on again', async (t) => {
  const notes = new App({ home: ['groceries'], work: ['report'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url, root } = cli;
  await imports.select([narrowed('work'), everything('tasks')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  const refusal = {
    message: 'notes is on, so its data cannot be deleted; run: disable notes',
  };
  await assert.rejects(imports.deleteData('notes', t.signal), refusal);
  await assert.rejects(imports.countRows('notes', t.signal), refusal);
  imports.disable(['notes']);

  const counted = await imports.countRows('notes', t.signal);
  const deleted = await imports.deleteData('notes', t.signal);
  const off = (await readStatus(imports)).find(
    ({ connector }) => connector === 'notes',
  );
  const left = {
    rows: await titles(url, 'notes'),
    others: await titles(url, 'tasks'),
    folder: existsSync(folder(root, narrowed('work'))),
    counted: await imports.countRows('notes', t.signal),
  };
  const saved = imports.saved();
  imports.enable(['notes']);
  await imports.sync(undefined, new Quiet(), t.signal);

  // The note and its account.
  assert.deepEqual([counted, deleted], [2, 2]);
  assert.strictEqual(off?.kind, 'off');
  assert.deepEqual(off.kept, { kind: 'nothing' });
  assert.deepEqual(left, {
    rows: [],
    others: ['call'],
    folder: false,
    counted: 0,
  });
  assert.deepEqual(saved, {
    enabled: [everything('tasks')],
    disabled: [narrowed('work')],
  });
  assert.deepEqual(notes.reads.at(-1), { accounts: ['work'], from: null });
  assert.deepEqual(await titles(url, 'notes'), ['report']);
});

test('the data of a connector is deleted with the text of its files, also when that text is all that remains', async (t) => {
  await using documents = await new TemporaryFiles().directory('documents-');
  await writeFile(join(documents.path, 'plan.txt'), 'a written plan');
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  notes.documents = documents.path;
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url, root } = cli;
  await imports.select([everything('notes')], t.signal);
  await imports.sync(undefined, new Quiet(), t.signal);
  imports.disable(['notes']);
  const state = async () => ({
    kept: (await readStatus(imports)).flatMap((connector) =>
      connector.connector === 'notes' && connector.kind === 'off'
        ? [connector.kept.kind]
        : [],
    ),
    rows: await imports.countRows('notes', t.signal),
    texts: await query(url, 'SELECT content FROM marts.notes_attachment_text'),
  });
  const loaded = await state();
  {
    // A clear that declares no derived dataset leaves what they made.
    await using wiring = await imports
      .connector('notes')
      .connections(
        folder(root, everything('notes')),
        everything('notes'),
        t.signal,
      );
    await new Pipeline({
      connections: wiring.connections,
      history: new PostgresSyncHistory({ url }),
      clock: globalThis,
      admission: new SemaphoreSlim(1),
    }).clear();
  }
  const textAlone = await state();

  const deleted = await imports.deleteData('notes', t.signal);

  const texts = [{ content: 'a written plan' }];
  // The note, its account, the document and its text.
  assert.deepEqual(loaded, { kept: ['data'], rows: 4, texts });
  assert.deepEqual(textAlone, { kept: ['data'], rows: 1, texts });
  assert.equal(deleted, 1);
  assert.deepEqual(await state(), { kept: ['nothing'], rows: 0, texts: [] });
});

test('the data of a connector is deleted once the watch that imports it stopped, and nothing loads after', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  notes.endless = true;
  const observer = new Quiet();
  const stop = new AbortController();
  const watch = imports.watch(undefined, observer, stop.signal);
  await using _ = stopped(watch, stop);
  await untilAborted(observer.loaded.wait(), t.signal);

  imports.disable(['notes']);
  const deleted = await imports.deleteData('notes', t.signal);

  assert.ok(deleted > 0);
  assert.deepEqual(observer.skips, [{ connector: 'notes', why: 'removed' }]);
  assert.equal(await imports.countRows('notes', t.signal), 0);
  assert.deepEqual(await titles(url, 'notes'), []);
});

test('a deletion that waits for the import to stop is refused once the connector is on again, and its rows stay', async (t) => {
  const notes = new App({ home: ['groceries'] });
  await using cli = await openImports({ notes }, t.signal);
  const { imports, url } = cli;
  await imports.select([everything('notes')], t.signal);
  const stop = new AbortController();
  const watch = imports.watch(undefined, new Quiet(), stop.signal);
  await using _ = stopped(watch, stop);
  await eventually(async () => (await syncState(imports)).kind === 'synced');

  imports.disable(['notes']);
  const refused = assert.rejects(imports.deleteData('notes', t.signal), {
    message: 'notes is on, so its data cannot be deleted; run: disable notes',
  });
  imports.enable(['notes']);
  await refused;

  assert.deepEqual(await titles(url, 'notes'), ['groceries']);
});

test('the options of a connector have each saved id that the app no longer lists, and an empty list too', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({});
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports } = cli;
  await imports.select(
    [{ ...everything('notes'), scope: { accountIds: ['home', 'gone'] } }],
    t.signal,
  );

  const narrowable = await imports.options('notes', t.signal);
  const empty = await imports.options('tasks', t.signal);

  assert.deepEqual(narrowable, [
    {
      scope: 'accountIds',
      options: [
        { id: 'home', label: 'home' },
        { id: 'gone', label: 'gone' },
      ],
    },
  ]);
  assert.deepEqual(empty, [{ scope: 'accountIds', options: [] }]);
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
  const unknown = {
    message: 'Unknown connector nots. The connectors are notes, tasks.',
  };
  await assert.rejects(
    imports.sync(['tasks', 'nots'], new Quiet(), t.signal),
    unknown,
  );
  await assert.rejects(
    imports.watch(['tasks', 'nots'], new Quiet(), t.signal),
    unknown,
  );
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

test('a sync of a connector that is off is refused also while no warehouse answers', async (t) => {
  const notes = new App({ home: ['groceries'] });
  const tasks = new App({ home: ['call'] });
  await using cli = await openImports({ notes, tasks }, t.signal);
  const { imports, url } = cli;
  imports.enable(['notes', 'tasks']);
  imports.disable(['notes']);
  // Only a session of another database can close this one.
  const server = new URL(url);
  const database = server.pathname.slice(1);
  server.pathname = '/postgres';
  await query(
    server.href,
    `ALTER DATABASE "${database}" ALLOW_CONNECTIONS false`,
  );

  const sync = imports.sync(['tasks', 'notes'], new Quiet(), t.signal);

  await assert.rejects(sync, {
    message: 'notes is not enabled; run: enable notes',
  });
});

test('a sync and a watch of a connector that is not loaded keep that as the error of its newest import, over an older one that no pass has', async (t) => {
  await using cli = await openImports({}, t.signal);
  const { imports, root } = cli;
  using settings = new Settings(root);
  settings.select([everything('gone')], {
    facts: () => ({ narrowsBy: () => false, datedBy: null }),
  });
  const unloaded = /gone.* could not be loaded/;

  settings.causes.importFailed('gone', 'its claim file is broken');
  await imports.sync(undefined, new Quiet(), t.signal);
  const synced = settings.causes.unrecorded('gone');
  settings.causes.importFailed('gone', 'its claim file is broken');
  const stop = new AbortController();
  let watched: boolean;
  {
    await using _ = stopped(
      imports.watch(undefined, new Quiet(), stop.signal),
      stop,
    );
    watched = await eventually(() =>
      unloaded.test(settings.causes.unrecorded('gone') ?? ''),
    );
  }

  assert.match(synced ?? '', unloaded);
  assert.ok(watched);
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
  assert.deepEqual(await syncState(imports), {
    kind: 'waiting',
    for: 'first-sync',
  });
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
  assert.deepEqual(oneNeverLoaded, {
    kind: 'waiting',
    for: 'first-sync',
  });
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
