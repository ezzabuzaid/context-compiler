import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

import { TemporaryFiles } from '@zukhruf/fs';

import { Settings, openSettingsDatabase } from '@workspace/settings';

import { Cli } from './cli.ts';

// The CLI as a checkout runs it: node with the built entry script, which the
// test target builds first.
const entry = resolve(import.meta.dirname, '../../../cli/dist/main.js');
// The PATH a Mac app gets from launchd, so the CLI finds nothing that only a
// developer's shell has.
const path = '/usr/bin:/bin:/usr/sbin:/sbin';

test('status parses what the real CLI prints for selected connectors: one it loads and one it does not', async (t) => {
  // Arrange: the selection that setup saves, without its sync. Accounts shows
  // the passes the warehouse recorded for it, if any; gone is a selected
  // connector that no folder holds.
  await using home = await new TemporaryFiles().directory('cc-cli-');
  const store = join(home.path, 'store');
  {
    using database = openSettingsDatabase(store);
    Settings.declaration.apply(database, { rows: 'keep' });
  }
  {
    using settings = new Settings(store);
    settings.select(
      ['accounts', 'gone'].map((connector) => ({
        connector,
        scope: {},
        includeAttachments: false,
      })),
      { facts: () => ({ narrowsBy: () => false, datedBy: null }) },
    );
  }
  const cli = new Cli([process.execPath, entry, '--directory', store], {
    HOME: home.path,
    PATH: path,
  });

  // Act
  await using lines = cli.watchStatus(t.signal);
  const { value: first } = await lines.next();

  // Assert
  assert.equal(first.type, 'snapshot');
  assert.equal(first.warehouse, 'reachable');
  const { connectors } = first;
  const accounts = connectors.find(({ connector }) => connector === 'accounts');
  assert.ok(accounts?.enabled);
  assert.equal(accounts.title, 'Accounts');
  assert.notEqual(accounts.selection, '');
  const gone = connectors.find(({ connector }) => connector === 'gone');
  assert.ok(gone?.enabled);
  assert.equal(gone.state, 'failed');
  assert.equal(gone.selection, 'its saved selection');
  assert.match(gone.error ?? '', /No connector named gone is loaded/);
  assert.deepEqual(gone.streams, []);
});

test('a CLI that exits with a failure rejects with its stderr', async (t) => {
  // Arrange: a store directory that is a file.
  await using home = await new TemporaryFiles().directory('cc-cli-', {
    files: { store: 'not a directory' },
  });
  const cli = new Cli(
    [process.execPath, entry, '--directory', join(home.path, 'store')],
    { HOME: home.path, PATH: path },
  );

  // Act
  const status = cli.watchStatus(t.signal).next();

  // Assert
  await assert.rejects(status, {
    name: 'ExitError',
    end: { exitCode: 1 },
    stderr: /EEXIST/,
  });
});
