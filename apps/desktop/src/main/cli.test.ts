import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

import { TemporaryFiles } from '@zukhruf/fs';
import { ExitError } from '@zukhruf/process';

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
  // The CLI prints each part of the status as soon as it has read it.
  let line = await lines.next();
  while (line.value.type !== 'snapshot') line = await lines.next();

  // Assert
  assert.equal(line.value.warehouse, 'reachable');
  const { connectors } = line.value;
  const accounts = connectors.find(({ connector }) => connector === 'accounts');
  assert.equal(accounts?.kind, 'on');
  assert.equal(accounts.title, 'Accounts');
  const gone = connectors.find(({ connector }) => connector === 'gone');
  assert.equal(gone?.kind, 'on');
  assert.equal(gone.state.kind, 'failed');
  assert.equal(gone.state.cause.kind, 'not-connected');
  assert.match(gone.state.cause.error, /No connector named gone is loaded/);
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
  await assert.rejects(status, (error) => {
    assert.ok(Error.isError(error));
    assert.match(error.message, /EEXIST/);
    assert.ok(error.cause instanceof ExitError);
    assert.deepEqual(error.cause.end, { exitCode: 1 });
    assert.match(error.cause.stderr, /EEXIST/);
    return true;
  });
});
