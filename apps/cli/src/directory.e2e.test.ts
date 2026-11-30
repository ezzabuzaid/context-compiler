import assert from 'node:assert/strict';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { TemporaryFiles } from '@zukhruf/fs';
import { test } from '@zukhruf/parameterized-test';
import { Command } from '@zukhruf/process';
import { RollbackJournal, open } from '@zukhruf/sqlite-open';

const entry = join(import.meta.dirname, '../dist/main.js');

void test.each(['default', 'relative', 'absolute'], (mode) =>
  test(`CLI uses the ${mode} store for setup, status and query`, async (t) => {
    // Keep the shared store's Unix socket within macOS's 103-byte path limit.
    await using scratch = await new TemporaryFiles().directory(
      'cli-directory-',
      { parent: '/tmp' },
    );
    const directory =
      mode === 'absolute' ? join(scratch.path, 'Apple Store') : 'Apple Store';
    const cli = (...args: string[]) =>
      new Command(
        process.execPath,
        [
          entry,
          ...(mode === 'default' ? [] : ['--directory', directory]),
          ...args,
        ],
        {
          cwd: scratch.path,
          env: { ...process.env, HOME: scratch.path },
          clock: globalThis,
        },
      ).run({ signal: t.signal });

    const setup = await cli(
      'setup',
      '--connector',
      'notes',
      '--no-attachments',
    );
    assert.equal(setup.exitCode, 0, setup.stderr);
    const status = await cli('status');
    assert.equal(status.exitCode, 0, status.stderr);
    assert.deepEqual(
      JSON.parse(status.stdout)
        .filter(({ enabled }: { enabled: boolean }) => enabled)
        .map(({ connector }: { connector: string }) => connector),
      ['notes'],
    );

    const shared = join(
      realpathSync(scratch.path),
      'Library/Application Support/Context Compiler/Imports',
    );
    const root =
      mode === 'default'
        ? shared
        : resolve(realpathSync(scratch.path), directory);
    assert.equal(
      existsSync(join(shared, 'settings.sqlite')),
      mode === 'default',
    );
    // Seed a real import to exercise the reader without needing the Mac's
    // private Notes store; the connector's tests cover producing its records.
    {
      using settings = open(join(root, 'settings.sqlite'), { readOnly: true });
      const database = settings
        .prepare('SELECT database FROM selected_connectors WHERE connector = ?')
        .get('notes')?.database;
      assert.ok(typeof database === 'string');
      assert.match(database, /^notes\/[0-9a-f]{16}\/data\.sqlite$/);
      const path = join(root, database);
      mkdirSync(dirname(path), { recursive: true });
      using imported = open(path, { journal: new RollbackJournal() });
      imported.exec(
        "CREATE TABLE notes (title TEXT); INSERT INTO notes VALUES ('Chosen store')",
      );
    }
    const query = await cli('query', 'notes', 'SELECT title FROM notes');
    assert.equal(query.exitCode, 0, query.stderr);
    assert.deepEqual(JSON.parse(query.stdout), [{ title: 'Chosen store' }]);
    const watch = await cli('sync', 'watch', '--help');
    assert.equal(watch.exitCode, 0, watch.stderr);
    assert.match(watch.stdout, /--connector/);
    assert.equal(existsSync(join(scratch.path, 'outputs')), false);
  }),
);

test('--directory requires a path before any store is opened', async (t) => {
  await using scratch = await new TemporaryFiles().directory('cli-directory-', {
    parent: '/tmp',
  });
  const result = await new Command(process.execPath, [entry, '--directory'], {
    cwd: scratch.path,
    env: { ...process.env, HOME: scratch.path },
    clock: globalThis,
  }).run({ signal: t.signal });
  assert.equal(result.exitCode, 1);
  assert.match(result.stderr, /--directory <path>.*argument missing/);
  assert.equal(existsSync(join(scratch.path, 'outputs')), false);
  assert.equal(
    existsSync(
      join(
        scratch.path,
        'Library/Application Support/Context Compiler/Imports',
      ),
    ),
    false,
  );
});
