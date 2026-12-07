import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

import { TemporaryFiles } from '@zukhruf/fs';
import { Postgres } from '@zukhruf/testing/postgres';
import postgres from 'postgres';

import {
  Catalog,
  Gauge,
  PassFinished,
  Source,
  type SourceMessage,
  Stream,
  passChannels,
} from '@eltjs/elt';
import {
  postgresSession,
  readPassStatus,
  warehouse as warehouseDeclaration,
} from '@eltjs/elt-postgresql';
import { MacOSDocumentParser } from '@eltjs/source-apple-macos/macos-document-parser';
import { Settings } from '@workspace/settings';

import type { Choice } from './choice.ts';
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
  return (await sql.unsafe(text)).map((row) => ({ ...row }));
}

// A store that the first check of a watch reads as changed, and that never
// changes after it.
class Unchanging extends Gauge {
  protected async read() {
    return 0;
  }
}

// What an SDK throws when macOS denies its store; each store throws its own.
class StoreDeniedError extends Error {}

// One store of an app: each of its streams lists the records it is given,
// each record with the file it names, if any. It fails to open with the
// error the test gives it, and says a denial of its own store is the user's
// to fix.
class Store extends Source {
  readonly identity: string;
  protected readonly catalog: Catalog;
  readonly #records: Readonly<
    Record<string, readonly Record<string, string>[]>
  >;
  readonly #denied: new (message: string) => StoreDeniedError;
  opening: Error | null = null;

  constructor(
    identity: string,
    records: Readonly<Record<string, readonly Record<string, string>[]>>,
    denied: new (message: string) => StoreDeniedError,
  ) {
    super();
    this.identity = identity;
    this.#records = records;
    this.#denied = denied;
    this.catalog = new Catalog(
      Object.keys(records).map(
        (name) =>
          new Stream({
            name,
            jsonSchema: {
              type: 'object',
              description: `One ${name} record.`,
              properties: {
                id: { type: 'string', description: 'The record.' },
                name: { type: 'string', description: 'Its name.' },
              },
              required: ['id'],
            },
            primaryKey: ['id'],
            supportedSyncModes: ['full_refresh', 'incremental'],
            supportsFileTransfer: true,
            sourceDefinedCursor: true,
          }),
      ),
    );
  }

  override coverage() {
    return { description: 'Every record.', selection: {} };
  }

  override async currentAsOf() {
    return null;
  }

  override failureType(error: unknown) {
    return error instanceof this.#denied ? 'config' : 'system';
  }

  protected override async open() {
    if (this.opening !== null) throw this.opening;
    return new AsyncDisposableStack();
  }

  override changeSignals(streams: readonly Stream[]) {
    return [
      { gauge: new Unchanging(), streams, interval: 1000, timeout: 1000 },
    ];
  }

  // A read that resumes from the cursor of a read that ended finds nothing
  // new.
  protected override async *extract(
    configuration: { readonly stream: Stream },
    state: unknown,
  ): AsyncGenerator<SourceMessage> {
    const stream = configuration.stream.name;
    if (typeof state === 'object' && state !== null && 'read' in state) return;
    for (const { file, ...data } of this.#records[stream] ?? [])
      yield file === undefined ? { stream, data } : { stream, data, file };
    yield { type: 'STATE', stream, state: { read: true } };
  }
}

class TwoStoreConnector extends Connector {
  readonly datedBy = null;
  protected readonly choices: readonly Choice[];
  protected override readonly probe?: string;
  protected readonly unscoped = [];
  protected readonly storeCopies = [];
  readonly #sources: readonly [Source, Source];

  constructor(
    warehouse: string,
    sources: readonly [Source, Source],
    choices: readonly Choice[] = [],
    probe?: string,
  ) {
    super(
      {
        warehouse,
        clock: globalThis,
        documentParser: new MacOSDocumentParser(),
        home: '',
        env: {},
        eventKitHelper: '',
      },
      { name: 'two-stores', title: 'Two Stores', folder: '/nonexistent' },
    );
    this.#sources = sources;
    this.choices = choices;
    this.probe = probe;
  }

  protected sources() {
    return this.#sources;
  }
}

const choice = (stream: string): Choice => ({
  stream,
  scope: 'collectionIds',
  title: stream,
  id: ({ id }) => String(id),
  label: ({ name }) => String(name),
});

function selected(
  settings: Settings,
  connector: Connector,
  includeAttachments = false,
) {
  const selection = {
    connector: connector.name,
    scope: {},
    includeAttachments,
  };
  settings.select([selection], {
    facts: () => connector,
  });
  return selection;
}

test(
  'an import of a connector with two sources loads both into the warehouse, with the text of the files each stored, and a rerun writes nothing',
  { timeout: 60_000 },
  async (t) => {
    await using scratch = await new TemporaryFiles().directory('sources-');
    await using database = await warehouses.database({ signal: t.signal });
    await mkdir(join(scratch.path, 'Store'));
    const invoice = join(scratch.path, 'Store/invoice.txt');
    const receipt = join(scratch.path, 'Store/receipt.txt');
    await writeFile(invoice, 'Careem invoice 4471');
    await writeFile(receipt, 'Talabat receipt 9902');
    const stores = [
      new Store(
        'chromium:dia',
        { notes: [{ id: 'n1', file: invoice }] },
        StoreDeniedError,
      ),
      new Store(
        'dia-desktop',
        { archivedTabs: [{ id: 't1', file: receipt }] },
        StoreDeniedError,
      ),
    ] as const;
    const connector = new TwoStoreConnector(database.connectionString, stores);
    installSettings(join(scratch.path, 'Imports'));
    using settings = new Settings(join(scratch.path, 'Imports'));
    const selection = selected(settings, connector, true);
    const written: number[] = [];
    // The channel also carries the passes of the tests that run beside it.
    const hear = (message: unknown) => {
      if (
        message instanceof PassFinished &&
        stores.some((store) => store === message.connection.source)
      )
        written.push(
          ...message.outcomes.map(({ count, deleted }) => count + deleted),
        );
    };
    passChannels.finish.subscribe(hear);
    try {
      const first = await connector.import(settings, selection);
      const loaded = written.splice(0);
      const rerun = await connector.import(settings, selection);

      const warehouse = database.connectionString;
      assert.deepEqual(
        [first, rerun],
        [{ status: 'imported' }, { status: 'imported' }],
      );
      assert.deepEqual(loaded, [1, 1]);
      assert.deepEqual(written, [0, 0]);
      assert.deepEqual(
        await query(warehouse, 'SELECT id FROM marts.two_stores_notes'),
        [{ id: 'n1' }],
      );
      assert.deepEqual(
        await query(warehouse, 'SELECT id FROM marts.two_stores_archived_tabs'),
        [{ id: 't1' }],
      );
      assert.deepEqual(
        await query(
          warehouse,
          'SELECT connector, status FROM marts.sync_status ORDER BY connector',
        ),
        [
          { connector: 'two-stores:chromium:dia', status: 'succeeded' },
          { connector: 'two-stores:dia-desktop', status: 'succeeded' },
        ],
      );
      assert.deepEqual(
        await query(
          warehouse,
          'SELECT content FROM marts.two_stores_attachment_text ORDER BY content',
        ),
        [
          { content: 'Careem invoice 4471' },
          { content: 'Talabat receipt 9902' },
        ],
      );
      assert.equal((await readPassStatus(warehouse)).pass?.state, 'succeeded');
    } finally {
      passChannels.finish.unsubscribe(hear);
    }
  },
);

test(
  "a second source the user must grant leaves the import partial and the user's to fix, while the first source loads",
  { timeout: 60_000 },
  async (t) => {
    await using scratch = await new TemporaryFiles().directory('sources-');
    await using database = await warehouses.database({ signal: t.signal });
    class NotesDeniedError extends StoreDeniedError {}
    class TabsDeniedError extends StoreDeniedError {}
    const tabs = new Store(
      'dia-desktop',
      { archivedTabs: [{ id: 't1' }] },
      TabsDeniedError,
    );
    const connector = new TwoStoreConnector(database.connectionString, [
      new Store('chromium:dia', { notes: [{ id: 'n1' }] }, NotesDeniedError),
      tabs,
    ]);
    installSettings(join(scratch.path, 'Imports'));
    using settings = new Settings(join(scratch.path, 'Imports'));
    const selection = selected(settings, connector);
    const denied = new TabsDeniedError('Dia’s archive is behind access.');
    tabs.opening = denied;

    const outcome = await connector.import(settings, selection);

    const { pass } = await readPassStatus(database.connectionString);
    assert.deepEqual(outcome, { status: 'imported' });
    assert.deepEqual(
      await query(
        database.connectionString,
        'SELECT id FROM marts.two_stores_notes',
      ),
      [{ id: 'n1' }],
    );
    assert.deepEqual([pass?.state, pass?.failureType], ['partial', 'config']);
    assert.match(pass?.error ?? '', /Dia’s archive is behind access\./);
    assert.equal(connector.failureType(denied), 'config');
    assert.equal(
      connector.failureType(new NotesDeniedError('Notes are denied.')),
      'config',
    );
    assert.equal(
      connector.failureType(new Error('The archive is corrupt.')),
      'system',
    );
  },
);

test('the choices of a connector are read from whichever of its sources declares each stream', async () => {
  // Listing choices loads nothing, so no warehouse answers at this address.
  const warehouse = 'postgres://localhost/unused';
  const sources = () =>
    [
      new Store(
        'chromium:dia',
        { profiles: [{ id: 'p1', name: 'Work' }] },
        StoreDeniedError,
      ),
      new Store(
        'dia-desktop',
        { spaces: [{ id: 's1', name: 'Reading' }] },
        StoreDeniedError,
      ),
    ] as const;

  const listed = await new TwoStoreConnector(warehouse, sources(), [
    choice('profiles'),
    choice('spaces'),
  ]).listChoices();
  // Reading the probe opens the store that declares it, so a denial of the
  // second store fails there.
  const [profiles, spaces] = sources();
  const denied = new StoreDeniedError('Dia’s spaces are behind access.');
  spaces.opening = denied;
  const probed = new TwoStoreConnector(
    warehouse,
    [profiles, spaces],
    [],
    'spaces',
  ).choiceRows();
  const undeclared = new TwoStoreConnector(warehouse, sources(), [
    choice('profiles'),
    choice('folders'),
  ]).listChoices();

  assert.deepEqual(
    listed.map(({ stream, options }) => [stream, options]),
    [
      ['profiles', [{ id: 'p1', label: 'Work' }]],
      ['spaces', [{ id: 's1', label: 'Reading' }]],
    ],
  );
  await assert.rejects(probed, (error) => error === denied);
  await assert.rejects(undeclared, {
    message:
      'No source of the Two Stores connector declares the stream folders',
  });
});

test(
  'two sources that declare one stream are refused as two writers of its table, not mixed in it',
  { timeout: 60_000 },
  async (t) => {
    await using scratch = await new TemporaryFiles().directory('sources-');
    await using database = await warehouses.database({ signal: t.signal });
    const connector = new TwoStoreConnector(database.connectionString, [
      new Store(
        'chromium:dia',
        { notes: [{ id: 'chromium' }] },
        StoreDeniedError,
      ),
      new Store('dia-desktop', { notes: [{ id: 'dia' }] }, StoreDeniedError),
    ]);
    installSettings(join(scratch.path, 'Imports'));
    using settings = new Settings(join(scratch.path, 'Imports'));
    const selection = selected(settings, connector);

    const outcome = await connector.import(settings, selection);

    const rows = await query(
      database.connectionString,
      'SELECT id FROM marts.two_stores_notes',
    );
    const [owner, refused] =
      rows[0]?.id === 'dia'
        ? ['two-stores:dia-desktop', 'two-stores:chromium:dia']
        : ['two-stores:chromium:dia', 'two-stores:dia-desktop'];
    assert.deepEqual(outcome, { status: 'imported' });
    assert.equal(rows.length, 1);
    assert.deepEqual(
      (
        await query(
          database.connectionString,
          'SELECT connector, status, error FROM marts.sync_status ORDER BY connector',
        )
      ).map(({ connector, status, error }) => [connector, status, error]),
      [owner, refused]
        .sort()
        .map((connection) =>
          connection === owner
            ? [owner, 'succeeded', null]
            : [
                refused,
                'failed',
                `The following copies did not load completely: ${refused}:notes: Target two_stores_notes is written by {"copy":"${owner}:notes"}; {"copy":"${refused}:notes"} cannot write it. A target has one writer; clear the owning copy, or drop the target, to reassign it.`,
              ],
        ),
    );
  },
);
