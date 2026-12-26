import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

import { SemaphoreSlim } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';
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
  type PostgresDestination,
  View,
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

const stream = (name: string) =>
  new Stream({
    name,
    jsonSchema: {
      type: 'object',
      description: `One ${name} record.`,
      properties: { id: { type: 'string', description: 'The record.' } },
      required: ['id'],
    },
    primaryKey: ['id'],
    supportedSyncModes: ['incremental'],
    sourceDefinedCursor: true,
  });

// An app with two stores: people always reads, and calls fails to read while
// the file broken exists beside it.
class TwoStoreSource extends LiveSource {
  readonly identity = 'two-stores';
  protected readonly catalog = new Catalog([stream('people'), stream('calls')]);
  readonly #broken: string;

  constructor(broken: string) {
    super();
    this.#broken = broken;
  }

  override coverage() {
    return { description: 'Every record.', selection: {} };
  }

  protected override async open() {
    return new AsyncDisposableStack();
  }

  override changeSignals(streams: readonly Stream[]) {
    return [
      { gauge: new Unchanging(), streams, interval: 1000, timeout: 1000 },
    ];
  }

  protected override async *extract({
    stream: { name },
  }: CopyConfiguration): AsyncGenerator<SourceMessage> {
    if (name === 'calls' && existsSync(this.#broken))
      throw new Error('calls cannot be read');
    yield { stream: name, data: { id: `${name}-1` } };
    yield { type: 'STATE', stream: name, state: null };
  }
}

// A view this connector declares over its stores' views.
type ViewSpec = Omit<ConstructorParameters<typeof View>[0], 'into'>;

// A connector with views over its stores' views.
class TwoStoreConnector extends Connector {
  readonly datedBy = null;
  protected readonly choices = [];
  protected readonly unscoped = [];
  protected readonly storeCopies = [];
  readonly #broken: string;
  readonly #views: readonly ViewSpec[];

  constructor(broken: string, views: readonly ViewSpec[], warehouse: string) {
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
        name: 'two-stores',
        title: 'Two Stores',
        group: 'own',
        folder: '/nonexistent',
      },
    );
    this.#broken = broken;
    this.#views = views;
  }

  protected override derived(destination: PostgresDestination) {
    return this.#views.map(
      (view) =>
        new View({ into: destination, ...view, name: this.view(view.name) }),
    );
  }

  protected sources() {
    return [new TwoStoreSource(this.#broken)] as const;
  }
}

const everyone: ViewSpec = {
  name: 'everyone',
  description: 'Each person.',
  columns: { person: 'A people id.' },
  sql: 'SELECT id AS person FROM two_stores_people',
};

const both: ViewSpec = {
  name: 'both',
  description: 'Each person with each call.',
  columns: { person: 'A people id.', call: 'A calls id.' },
  sql: 'SELECT p.id AS person, c.id AS call FROM two_stores_people p, two_stores_calls c',
};

async function imports(
  directory: string,
  warehouse: string,
  views: readonly ViewSpec[],
) {
  const broken = join(directory, 'broken');
  const connector = new TwoStoreConnector(broken, views, warehouse);
  installSettings(join(directory, 'Imports'));
  const settings = new Settings(join(directory, 'Imports'));
  const selection = {
    connector: connector.name,
    scope: {},
    includeAttachments: false,
  };
  settings.select([selection], {
    facts: () => connector,
  });
  return {
    settings,
    selection,
    break: () => writeFile(broken, ''),
    repair: () => rm(broken),
    import: (signal: AbortSignal) =>
      connector.import(settings, selection, signal),
    views: async () =>
      (
        await query(
          warehouse,
          `SELECT table_name AS name FROM information_schema.views
           WHERE table_schema = 'marts' AND table_name IN ('two_stores_both', 'two_stores_everyone')
           UNION ALL SELECT name FROM marts.catalog
           WHERE name IN ('two_stores_both', 'two_stores_everyone') ORDER BY name`,
        )
      ).map(({ name }) => name),
  };
}

test("a connector's view that reads a stream whose first pass failed waits for it without failing the import, its other views publish, and it is published once the stream loaded", async (t) => {
  await using scratch = await new TemporaryFiles().directory('views-');
  await using database = await warehouses.database({ signal: t.signal });
  const app = await imports(scratch.path, database.connectionString, [
    both,
    everyone,
  ]);
  try {
    await app.break();

    // The calls failure is in the sync history; both has nothing to read yet.
    assert.deepEqual(await app.import(t.signal), { status: 'imported' });
    assert.deepEqual(await app.views(), [
      'two_stores_everyone',
      'two_stores_everyone',
    ]);
    assert.equal(app.settings.connectionFailure(app.selection), undefined);

    await app.repair();
    assert.deepEqual(await app.import(t.signal), { status: 'imported' });

    // Published, and described in the catalog.
    assert.deepEqual(await app.views(), [
      'two_stores_both',
      'two_stores_both',
      'two_stores_everyone',
      'two_stores_everyone',
    ]);
  } finally {
    app.settings[Symbol.dispose]();
  }
});

test('a view that cannot be published once every stream loaded fails the import, which the settings keep', async (t) => {
  await using scratch = await new TemporaryFiles().directory('views-');
  await using database = await warehouses.database({ signal: t.signal });
  const app = await imports(scratch.path, database.connectionString, [
    {
      ...both,
      sql: 'SELECT p.id AS person, c.missing AS call FROM two_stores_people p, two_stores_calls c',
    },
  ]);
  try {
    await assert.rejects(
      app.import(t.signal),
      /column c\.missing does not exist/,
    );
    assert.match(
      app.settings.connectionFailure(app.selection)?.error ?? '',
      /column c\.missing does not exist/,
    );
  } finally {
    app.settings[Symbol.dispose]();
  }
});
