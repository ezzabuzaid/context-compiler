import assert from 'node:assert/strict';
import { mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { TemporaryFiles } from '@zukhruf/fs';
import { SchemaDriftError } from '@zukhruf/schema-drift';
import { open } from '@zukhruf/sqlite-open';

import { catalog } from '@eltjs/elt-sqlite';

import {
  type ConnectorFacts,
  ConnectorRemovedError,
  Settings,
  selectionProblems,
} from './index.ts';

// Notes narrows by account and folder and is dated; Contacts narrows by
// container only and has no dates; Books cannot be narrowed.
const facts = (connector: string): ConnectorFacts => ({
  narrowsBy: (kind) =>
    connector === 'notes' ||
    (connector === 'contacts' && kind === 'collectionIds'),
  datedBy: connector === 'notes' ? 'last modified' : null,
});
const options = { facts };

// Makes settings.sqlite under root as the CLI does at start (#6879).
function install(root: string): void {
  using database = Settings.open(root);
  Settings.declaration.apply(database, { rows: 'keep' });
  catalog.apply(database, { rows: 'keep' });
  Settings.publish(database, root);
}

test('a selection is checked against what each connector can be narrowed by', () => {
  assert.deepEqual(
    selectionProblems(
      [
        { connector: 'notes', scope: {}, includeAttachments: true },
        { connector: 'notes', scope: {}, includeAttachments: false },
        {
          connector: 'contacts',
          scope: {
            accountIds: ['a'],
            collectionIds: ['c', 'c'],
            startAt: '2025-01-01T00:00:00.000Z',
          },
          includeAttachments: true,
        },
        {
          connector: 'books',
          scope: { collectionIds: [] },
          includeAttachments: true,
        },
        {
          connector: 'notes',
          scope: {
            startAt: '2025-02-01T00:00:00.000Z',
            endAt: '2025-01-01T00:00:00.000Z',
          },
          includeAttachments: true,
        },
      ],
      facts,
    ),
    [
      'notes: choose each connector once',
      'contacts: cannot be narrowed by account IDs',
      'contacts: choose each collection once',
      'contacts: date filtering is unavailable',
      'books: cannot be narrowed by collection IDs',
      'books: choose at least one collection',
      'notes: choose each connector once',
      'notes: start must precede end',
    ],
  );
  assert.deepEqual(
    selectionProblems(
      [
        {
          connector: 'notes',
          scope: { accountIds: ['a'], startAt: '2025-01-01T00:00:00.000Z' },
          includeAttachments: true,
        },
      ],
      facts,
    ),
    [],
  );
});

test(
  'settings.sqlite and its -wal and -shm files are readable by their owner only',
  { skip: process.platform === 'win32' },
  async () => {
    await using scratch = await new TemporaryFiles().directory('store-');
    install(scratch.path);
    install(scratch.path);
    using store = new Settings(scratch.path);
    store.select(
      [{ connector: 'notes', scope: {}, includeAttachments: true }],
      options,
    );

    const modes = ['', '-wal', '-shm'].map(
      (suffix) =>
        statSync(join(scratch.path, `settings.sqlite${suffix}`)).mode & 0o777,
    );

    assert.deepEqual(modes, [0o600, 0o600, 0o600]);
  },
);

test('a store moved to another folder still names its imports and their failures', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  const notes = { connector: 'notes', scope: {}, includeAttachments: true };
  const before = join(scratch.path, 'before');
  const after = join(scratch.path, 'after');
  install(before);
  {
    using store = new Settings(before);
    store.select([notes], options);
    store.saveConnectionFailure(notes, 'Notes could not be opened.', 'config');
  }
  renameSync(before, after);

  using moved = new Settings(after);
  using removal = moved.removal(notes, globalThis);

  assert.equal(removal.signal.aborted, false);
  assert.equal(
    moved.connectionFailure(notes)?.error,
    'Notes could not be opened.',
  );
});

test('a store that no install made is refused with SchemaDriftError', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');

  assert.throws(
    () => new Settings(scratch.path),
    (error) =>
      error instanceof SchemaDriftError &&
      /selections \(table\) is missing/.test(error.message),
  );
});

test('a store whose table another version declared otherwise is refused until an install keeps its selection', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  const notes = { connector: 'notes', scope: {}, includeAttachments: true };
  install(scratch.path);
  {
    using store = new Settings(scratch.path);
    store.select([notes], options);
  }
  {
    using database = open(join(scratch.path, 'settings.sqlite'));
    database.exec(`DROP TABLE connection_failures;
      CREATE TABLE connection_failures (directory TEXT PRIMARY KEY, error TEXT NOT NULL)`);
  }
  const refused = (() => {
    try {
      new Settings(scratch.path)[Symbol.dispose]();
    } catch (error) {
      return error;
    }
  })();

  install(scratch.path);

  using store = new Settings(scratch.path);
  assert.ok(refused instanceof SchemaDriftError);
  assert.deepEqual(store.selections(), [notes]);
});

test('a changed selection leaves its previous import stale, and a selection with problems changes nothing', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  using store = new Settings(scratch.path);
  const everything = {
    connector: 'notes',
    scope: {},
    includeAttachments: true,
  };
  store.select([everything], options);
  mkdirSync(store.directory(everything), { recursive: true });

  assert.throws(
    () =>
      store.select(
        [
          {
            connector: 'books',
            scope: { accountIds: ['a'] },
            includeAttachments: true,
          },
        ],
        options,
      ),
    /books: cannot be narrowed by account IDs/,
  );
  assert.deepEqual(store.selections(), [everything]);
  assert.deepEqual(store.staleImports(), []);

  const metadata = { ...everything, includeAttachments: false };
  store.select([metadata], options);
  mkdirSync(store.directory(metadata), { recursive: true });
  assert.deepEqual(store.selections(), [metadata]);
  assert.deepEqual(store.staleImports(), [store.directory(everything)]);
  store.select([], options);
  assert.deepEqual(
    store.staleImports().sort(),
    [store.directory(everything), store.directory(metadata)].sort(),
  );
});

test('removing a connector stops its running import', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  const notes = { connector: 'notes', scope: {}, includeAttachments: true };
  using store = new Settings(scratch.path);
  store.select([notes], options);
  using removal = store.removal(notes, globalThis);
  const removed = Promise.withResolvers<unknown>();
  removal.signal.addEventListener(
    'abort',
    () => removed.resolve(removal.signal.reason),
    { once: true },
  );

  // Another setup removes Notes while its import runs.
  {
    using other = new Settings(scratch.path);
    other.select([], options);
  }
  const reason = await removed.promise;

  assert.ok(reason instanceof ConnectorRemovedError);
  assert.equal(reason.message, 'notes was removed from the selection');
});

test('a selection that keeps a connector never stops its import', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  const notes = { connector: 'notes', scope: {}, includeAttachments: true };
  const books = { connector: 'books', scope: {}, includeAttachments: true };
  using store = new Settings(scratch.path);
  store.select([notes], options);
  using removal = store.removal(notes, globalThis);

  store.select([notes, books], options);
  await new Promise((resolve) => setTimeout(resolve, 1_500));

  assert.equal(removal.signal.aborted, false);
});

test('a selection that no longer names the import stops it before the first heartbeat', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  const notes = { connector: 'notes', scope: {}, includeAttachments: true };
  using store = new Settings(scratch.path);
  store.select([], options);

  using removal = store.removal(notes, globalThis);

  assert.ok(removal.signal.reason instanceof ConnectorRemovedError);
});

test('a selection that cannot be read stops the import with its error and leaves the process running', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  const notes = { connector: 'notes', scope: {}, includeAttachments: true };
  using store = new Settings(scratch.path);
  store.select([notes], options);
  using removal = store.removal(notes, globalThis);
  const stopped = Promise.withResolvers<unknown>();
  removal.signal.addEventListener(
    'abort',
    () => stopped.resolve(removal.signal.reason),
    { once: true },
  );

  // Only another program can take the table away; no operation of Settings does.
  {
    using other = open(join(scratch.path, 'settings.sqlite'));
    other.exec('DROP TABLE selections');
  }
  const reason = await stopped.promise;

  assert.ok(Error.isError(reason));
  assert.match(reason.message, /no such table: selections/);
});

test('a disposed removal checks no more', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  const notes = { connector: 'notes', scope: {}, includeAttachments: true };
  using store = new Settings(scratch.path);
  store.select([notes], options);
  const removal = store.removal(notes, globalThis);

  removal[Symbol.dispose]();
  store.select([], options);
  await new Promise((resolve) => setTimeout(resolve, 1_500));

  assert.equal(removal.signal.aborted, false);
});

test('the transcription choice persists independently of connector selections and can be turned off', async () => {
  await using directory = await new TemporaryFiles().directory(
    'transcription-settings-',
  );
  install(directory.path);
  {
    using settings = new Settings(directory.path);
    assert.equal(settings.transcription(), null);
    settings.select(
      [{ connector: 'notes', scope: {}, includeAttachments: true }],
      options,
    );
    settings.setTranscription('cohere-transcribe-arabic-07-2026-Q8_0.gguf');
  }
  {
    using settings = new Settings(directory.path);
    assert.equal(
      settings.transcription(),
      'cohere-transcribe-arabic-07-2026-Q8_0.gguf',
    );
    assert.equal(settings.selections()[0]?.connector, 'notes');
    settings.setTranscription(null);
  }
  using settings = new Settings(directory.path);
  assert.equal(settings.transcription(), null);
  assert.equal(settings.selections()[0]?.connector, 'notes');
});
