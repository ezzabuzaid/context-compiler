import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

import { TemporaryFiles } from '@zukhruf/fs';
import { open } from '@zukhruf/sqlite-open';

import {
  Catalog,
  type CopyConfiguration,
  Gauge,
  Source,
  type SourceMessage,
  Stream,
} from '@eltjs/elt';
import {
  type SQLiteDestination,
  View,
  openDestination,
  warehouse,
} from '@eltjs/elt-sqlite';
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

  constructor(broken: string, views: readonly ViewSpec[]) {
    super(
      {
        clock: globalThis,
        documentParser: new MacOSDocumentParser(),
        home: '',
        env: {},
        eventKitHelper: '',
      },
      { name: 'two-stores', title: 'Two Stores', folder: '/nonexistent' },
    );
    this.#broken = broken;
    this.#views = views;
  }

  protected override derived(destination: SQLiteDestination) {
    return this.#views.map((view) => new View({ into: destination, ...view }));
  }

  protected sources() {
    return [new TwoStoreSource(this.#broken)] as const;
  }
}

const everyone: ViewSpec = {
  name: 'everyone',
  description: 'Each person.',
  columns: { person: 'A people id.' },
  sql: 'SELECT id AS person FROM people',
};

const both: ViewSpec = {
  name: 'both',
  description: 'Each person with each call.',
  columns: { person: 'A people id.', call: 'A calls id.' },
  sql: 'SELECT p.id AS person, c.id AS call FROM people p, calls c',
};

async function imports(directory: string, views: readonly ViewSpec[]) {
  const broken = join(directory, 'broken');
  const connector = new TwoStoreConnector(broken, views);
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
  // The host applies elt's warehouse declaration before the first pass (#6879).
  mkdirSync(settings.directory(selection), { recursive: true });
  {
    using database = openDestination(settings.database(selection));
    warehouse.apply(database, { rows: 'keep' });
  }
  return {
    settings,
    selection,
    break: () => writeFile(broken, ''),
    repair: () => rm(broken),
    import: () => connector.import(settings, selection),
    views: () => {
      using database = open(settings.database(selection), {
        readOnly: true,
      });
      return database
        .prepare(
          `SELECT name FROM sqlite_schema WHERE type = 'view' AND name IN ('both', 'everyone')
           UNION ALL SELECT name FROM catalog WHERE name IN ('both', 'everyone') ORDER BY name`,
        )
        .all()
        .map(({ name }) => name);
    },
  };
}

test("a connector's view that reads a stream whose first pass failed waits for it without failing the import, its other views publish, and it is published once the stream loaded", async () => {
  await using scratch = await new TemporaryFiles().directory('views-');
  const app = await imports(scratch.path, [both, everyone]);
  try {
    await app.break();

    // The calls failure is in the sync history; both has nothing to read yet.
    assert.deepEqual(await app.import(), { status: 'imported' });
    assert.deepEqual(app.views(), ['everyone', 'everyone']);
    assert.equal(app.settings.connectionFailure(app.selection), undefined);

    await app.repair();
    assert.deepEqual(await app.import(), { status: 'imported' });

    // Published, and described in the catalog.
    assert.deepEqual(app.views(), ['both', 'both', 'everyone', 'everyone']);
  } finally {
    app.settings[Symbol.dispose]();
  }
});

test('a view that cannot be published once every stream loaded fails the import, which the settings keep', async () => {
  await using scratch = await new TemporaryFiles().directory('views-');
  const app = await imports(scratch.path, [
    {
      ...both,
      sql: 'SELECT p.id AS person, c.missing AS call FROM people p, calls c',
    },
  ]);
  try {
    await assert.rejects(app.import(), /no such column: c\.missing/);
    assert.match(
      app.settings.connectionFailure(app.selection)?.error ?? '',
      /no such column: c\.missing/,
    );
  } finally {
    app.settings[Symbol.dispose]();
  }
});
