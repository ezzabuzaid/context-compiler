import assert from 'node:assert/strict';
import { renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { TemporaryFiles } from '@zukhruf/fs';
import { SchemaDriftError } from '@zukhruf/schema-drift';
import { open } from '@zukhruf/sqlite-open';
import { TestClock } from '@zukhruf/testing/clock';

import {
  type ConnectorFacts,
  ConnectorRemovedError,
  Settings,
  openSettingsDatabase,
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
  using database = openSettingsDatabase(root);
  Settings.declaration.apply(database, { rows: 'keep' });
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

test('settings.sqlite and its -wal and -shm files are readable by their owner only', async () => {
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
});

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
    store.saveConnectionFailure(notes, 'Notes could not be opened.');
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
      return undefined;
    } catch (error) {
      return error;
    }
  })();

  install(scratch.path);

  using store = new Settings(scratch.path);
  assert.ok(refused instanceof SchemaDriftError);
  assert.deepEqual(store.enabled(), [notes]);
});

test('a saved scope that is not one is refused rather than read as everything', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  using store = new Settings(scratch.path);
  store.select(
    [{ connector: 'notes', scope: {}, includeAttachments: true }],
    options,
  );
  {
    using database = open(join(scratch.path, 'settings.sqlite'));
    database.exec(`UPDATE selections SET scope = '{"accountIds":"work"}'`);
  }

  assert.throws(() => store.saved(), {
    name: 'TypeError',
    message: 'Invalid stored scope',
  });
});

test('a changed selection saves the import that it replaces until that is cleared, and a selection with problems changes nothing', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  using store = new Settings(scratch.path);
  const everything = {
    connector: 'notes',
    scope: {},
    includeAttachments: true,
  };
  store.select([everything], options);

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
  assert.deepEqual(store.enabled(), [everything]);
  assert.deepEqual(store.replaced.of('notes'), []);
  assert.equal(store.replaced.begun('notes'), undefined);
  assert.deepEqual(store.replaced.connectors(), []);

  const metadata = { ...everything, includeAttachments: false };
  store.select([metadata], options);
  store.select([metadata], options);
  assert.deepEqual(store.enabled(), [metadata]);
  assert.deepEqual(store.replaced.of('notes'), [everything]);
  assert.deepEqual(store.replaced.connectors(), ['notes']);

  store.replaced.cleared(everything);
  assert.deepEqual(store.replaced.of('notes'), []);
  assert.deepEqual(store.replaced.connectors(), []);
  assert.equal(store.replaced.begun('notes')?.why, 'new-selection');
});

test('the same ids in another order are the same selection', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  using store = new Settings(scratch.path);
  const narrowed = (accountIds: string[], collectionIds: string[]) => ({
    connector: 'notes',
    scope: { accountIds, collectionIds },
    includeAttachments: true,
  });
  store.select([narrowed(['work', 'home'], ['b', 'a'])], options);

  store.select([narrowed(['home', 'work'], ['a', 'b'])], options);

  assert.deepEqual(store.replaced.of('notes'), []);
  assert.deepEqual(store.enabled(), [narrowed(['home', 'work'], ['a', 'b'])]);
  assert.equal(
    store.directory(narrowed(['work', 'home'], ['b', 'a'])),
    store.directory(narrowed(['home', 'work'], ['a', 'b'])),
  );
});

test('only the data of a connector that is off can be discarded, and its selection stays', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  using store = new Settings(scratch.path);
  const notes = {
    connector: 'notes',
    scope: { accountIds: ['work'] },
    includeAttachments: true,
  };
  store.select([notes], options);

  assert.throws(() => store.discard('notes'), {
    message: 'notes is on, so its data cannot be deleted; run: disable notes',
  });
  const whileOn = store.replaced.of('notes');
  store.disable(['notes']);
  store.discard('notes');

  assert.deepEqual(whileOn, []);
  assert.deepEqual(store.replaced.of('notes'), [notes]);
  assert.deepEqual(store.replaced.connectors(), ['notes']);
  assert.equal(store.replaced.begun('notes')?.why, 'deletion');
  assert.deepEqual(store.saved(), { enabled: [], disabled: [notes] });
});

test('a connector that is turned off keeps its selection, its import and its connection failure, and resumes them', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  using store = new Settings(scratch.path);
  const notes = {
    connector: 'notes',
    scope: { accountIds: ['work'] },
    includeAttachments: false,
  };
  const books = { connector: 'books', scope: {}, includeAttachments: true };
  store.select([notes, books], options);
  store.saveConnectionFailure(notes, 'Notes could not be opened.');

  const kept = store.disable(['notes']);
  const whileOff = store.saved();
  // A selection of another connector forgets the failures of replaced imports.
  store.select([books], options);
  const replacedWhileOff = store.replaced.of('notes');
  const resumed = store.enable(['notes']);

  assert.deepEqual(kept, [notes]);
  assert.deepEqual(whileOff, { enabled: [books], disabled: [notes] });
  assert.deepEqual(replacedWhileOff, []);
  assert.deepEqual(resumed, [notes]);
  assert.deepEqual(store.saved(), { enabled: [notes, books], disabled: [] });
  assert.equal(
    store.connectionFailure(notes)?.error,
    'Notes could not be opened.',
  );
});

test('a connector with no saved selection is turned on with everything, and turning it off saves nothing', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  using store = new Settings(scratch.path);

  const off = store.disable(['notes']);
  const savedOff = store.saved();
  const on = store.enable(['notes']);

  const everything = {
    connector: 'notes',
    scope: {},
    includeAttachments: true,
  };
  assert.deepEqual(off, []);
  assert.deepEqual(savedOff, { enabled: [], disabled: [] });
  assert.deepEqual(on, [everything]);
  assert.deepEqual(store.enabled(), [everything]);
});

test('a selection changes only the connectors it names, one that no host loads any more included, and turns them on', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  using store = new Settings(scratch.path);
  const gone = { connector: 'gone', scope: {}, includeAttachments: true };
  const books = { connector: 'books', scope: {}, includeAttachments: true };
  const notes = { connector: 'notes', scope: {}, includeAttachments: true };
  store.select([gone, books, notes], options);
  store.disable(['books', 'notes']);
  const narrowed = { ...notes, scope: { accountIds: ['work'] } };

  store.select([narrowed], {
    facts: (connector) => {
      if (connector === 'gone') throw new Error('Unknown connector gone');
      return facts(connector);
    },
  });

  assert.deepEqual(store.saved(), {
    enabled: [gone, narrowed],
    disabled: [books],
  });
});

test('an install keeps each selection of a store made before connectors could be turned off, and all of them are on', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  {
    using database = open(join(scratch.path, 'settings.sqlite'));
    database.exec(`DROP TABLE selections;
      CREATE TABLE selections (position INTEGER PRIMARY KEY, connector TEXT NOT NULL UNIQUE, scope TEXT NOT NULL, include_attachments INTEGER NOT NULL, directory TEXT NOT NULL);
      INSERT INTO selections VALUES
        (0, 'notes', '{"accountIds":["work"]}', 0, 'notes/0123456789abcdef'),
        (1, 'books', '{}', 1, 'books/0123456789abcdef')`);
  }

  install(scratch.path);

  using store = new Settings(scratch.path);
  assert.deepEqual(store.saved(), {
    enabled: [
      {
        connector: 'notes',
        scope: { accountIds: ['work'] },
        includeAttachments: false,
      },
      { connector: 'books', scope: {}, includeAttachments: true },
    ],
    disabled: [],
  });
});

test('the settings of a build that published a view for readers still open, with the selection kept', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  using database = openSettingsDatabase(scratch.path);
  database.exec(`CREATE TABLE selections (position INTEGER PRIMARY KEY, connector TEXT NOT NULL UNIQUE, scope TEXT NOT NULL, include_attachments INTEGER NOT NULL, directory TEXT NOT NULL);
    CREATE TABLE connection_failures (directory TEXT PRIMARY KEY, error TEXT NOT NULL, failure_type TEXT NOT NULL CHECK (failure_type IN ('config', 'system')), failed_at TEXT NOT NULL);
    CREATE TABLE transcription (id INTEGER PRIMARY KEY CHECK (id = 1), model TEXT NOT NULL);
    CREATE VIEW "selected_connectors" AS SELECT s."connector", s."scope", s."include_attachments", s."directory" || '/data.sqlite' AS "database", f."error" AS "connection_error", f."failure_type" AS "connection_failure_type", f."failed_at" AS "connection_failed_at" FROM "selections" s LEFT JOIN "connection_failures" f ON f."directory" = s."directory" ORDER BY s."position";
    INSERT INTO selections VALUES (1, 'notes', '{}', 1, 'notes/0123456789abcdef')`);

  Settings.declaration.apply(database, { rows: 'keep' });

  Settings.declaration.check(database);
  using store = new Settings(scratch.path);
  assert.deepEqual(store.saved(), {
    enabled: [{ connector: 'notes', scope: {}, includeAttachments: true }],
    disabled: [],
  });
});

test('turning a connector off stops its running import', async () => {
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

  // Another command turns Notes off while its import runs.
  {
    using other = new Settings(scratch.path);
    other.disable(['notes']);
  }
  const reason = await removed.promise;

  assert.ok(reason instanceof ConnectorRemovedError);
  assert.equal(
    reason.message,
    'notes was turned off or given another selection',
  );
});

test('a selection of another connector never stops an import', async (t) => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  const notes = { connector: 'notes', scope: {}, includeAttachments: true };
  const books = { connector: 'books', scope: {}, includeAttachments: true };
  using store = new Settings(scratch.path);
  store.select([notes], options);
  await using clock = new TestClock(t, 0);
  using removal = store.removal(notes, clock);

  store.select([books], options);
  await clock.tick(1_500);

  assert.equal(removal.signal.aborted, false);
});

test('an import whose connector is off stops at once', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  const notes = { connector: 'notes', scope: {}, includeAttachments: true };
  using store = new Settings(scratch.path);
  store.select([notes], options);
  store.disable(['notes']);

  using removal = store.removal(notes, globalThis);

  assert.ok(removal.signal.reason instanceof ConnectorRemovedError);
});

test('a selection changed and changed back stops its import, whose rows must go first', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  const notes = { connector: 'notes', scope: {}, includeAttachments: true };
  using store = new Settings(scratch.path);
  store.select([notes], options);

  store.select([{ ...notes, includeAttachments: false }], options);
  store.select([notes], options);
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
  // The import reads its selection again at a hint, as this write sends one.
  store.saveConnectionFailure(notes, 'Notes could not be opened.');
  const reason = await stopped.promise;

  assert.ok(Error.isError(reason));
  assert.match(reason.message, /no such table: selections/);
});

test('a disposed removal checks no more', async (t) => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  const notes = { connector: 'notes', scope: {}, includeAttachments: true };
  using store = new Settings(scratch.path);
  store.select([notes], options);
  await using clock = new TestClock(t, 0);
  const removal = store.removal(notes, clock);

  removal[Symbol.dispose]();
  store.disable(['notes']);
  await clock.tick(1_500);

  assert.equal(removal.signal.aborted, false);
});

test('the transcription choice persists independently of connector selections and can be turned off', async () => {
  await using directory = await new TemporaryFiles().directory(
    'transcription-settings-',
  );
  install(directory.path);
  {
    using settings = new Settings(directory.path);
    assert.equal(settings.transcription.model(), null);
    settings.select(
      [{ connector: 'notes', scope: {}, includeAttachments: true }],
      options,
    );
    settings.transcription.choose('cohere-transcribe-arabic-07-2026-Q8_0.gguf');
  }
  {
    using settings = new Settings(directory.path);
    assert.equal(
      settings.transcription.model(),
      'cohere-transcribe-arabic-07-2026-Q8_0.gguf',
    );
    assert.equal(settings.enabled()[0]?.connector, 'notes');
    settings.transcription.choose(null);
  }
  using settings = new Settings(directory.path);
  assert.equal(settings.transcription.model(), null);
  assert.equal(settings.enabled()[0]?.connector, 'notes');
});

test('runs of the watch that die before launchd says how the last one ended still count from the first failed one', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  using settings = new Settings(scratch.path);
  const { watchRuns } = settings;

  for (const pid of [1, 2, 3])
    watchRuns.started({ pid, startedAt: `2026-12-26T10:00:0${pid}.000Z` });

  assert.deepEqual(watchRuns.newest(), {
    pid: 3,
    startedAt: '2026-12-26T10:00:03.000Z',
    kind: 'crashing',
    failingSince: '2026-12-26T10:00:01.000Z',
  });
});

test('a run of the watch tells of its start before launchd says how the last one ended', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  using settings = new Settings(scratch.path);
  await using hints = settings.hints(globalThis);
  await hints.listen();
  const hint = new Promise((resolve) => {
    hints.once('hint', resolve);
  });

  settings.watchRuns.started({ pid: 1, startedAt: '2026-12-26T10:00:01.000Z' });

  assert.deepEqual(await hint, { kind: 'run' });
});

test('a run of the watch blames no run before it that launchd says did not fail', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  using settings = new Settings(scratch.path);
  const { watchRuns } = settings;
  const run = { pid: 2, startedAt: '2026-12-26T10:00:02.000Z' };
  watchRuns.started({ pid: 1, startedAt: '2026-12-26T10:00:01.000Z' });
  watchRuns.started(run);

  watchRuns.judged(run, { failed: false });

  assert.deepEqual(watchRuns.newest(), { ...run, kind: 'starting' });
});

test('a run of the watch whose start could not be recorded is recorded once launchd answered', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  using settings = new Settings(scratch.path);
  const { watchRuns } = settings;
  const run = { pid: 2, startedAt: '2026-12-26T10:00:02.000Z' };
  watchRuns.started({ pid: 1, startedAt: '2026-12-26T10:00:01.000Z' });

  watchRuns.judged(run, { failed: true });

  assert.deepEqual(watchRuns.newest(), {
    ...run,
    kind: 'retrying',
    failingSince: '2026-12-26T10:00:01.000Z',
  });
});

test('a replaced job of the watch leaves none of its runs, and an unchanged one keeps its run', async () => {
  await using scratch = await new TemporaryFiles().directory('store-');
  install(scratch.path);
  using settings = new Settings(scratch.path);
  const { watchRuns } = settings;
  watchRuns.started({ pid: 1, startedAt: '2026-12-26T10:00:01.000Z' });

  watchRuns.forgetBefore(new Date('2026-12-26T10:00:00.500Z'));
  const kept = watchRuns.newest();
  watchRuns.forgetBefore(new Date('2026-12-26T10:00:01.500Z'));

  assert.equal(kept?.pid, 1);
  assert.equal(watchRuns.newest(), undefined);
});
