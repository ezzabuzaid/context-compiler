import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

import { poll } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';

import { Settings } from '@workspace/settings';

import { Cli } from './cli.ts';

// The CLI as a checkout runs it: node with the built entry script, which the
// test target builds first.
const entry = resolve(import.meta.dirname, '../../../cli/dist/main.js');
// The PATH a Mac app gets from launchd, so the CLI finds nothing that only a
// developer's shell has.
const path = '/usr/bin:/bin:/usr/sbin:/sbin';

test('status parses what the real CLI prints for a new store: each connector, none selected', async (t) => {
  // Arrange
  await using home = await new TemporaryFiles().directory('cc-cli-');
  const cli = new Cli(
    [process.execPath, entry, '--directory', join(home.path, 'store')],
    { HOME: home.path, PATH: path },
  );

  // Act
  const statuses = await cli.status(t.signal);

  // Assert
  assert.ok(statuses.length > 0);
  assert.ok(statuses.every((status) => !status.enabled));
  assert.deepEqual(
    statuses.find(({ connector }) => connector === 'accounts'),
    { connector: 'accounts', title: 'Accounts', enabled: false },
  );
});

test('status parses what the real CLI prints for selected connectors: one it loads and one it does not', async (t) => {
  // Arrange: the selection that setup saves, without its sync. Accounts shows
  // the passes the warehouse recorded for it, if any; gone is a selected
  // connector that no folder holds.
  await using home = await new TemporaryFiles().directory('cc-cli-');
  const store = join(home.path, 'store');
  {
    using database = Settings.open(store);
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
  const statuses = await cli.status(t.signal);

  // Assert
  const accounts = statuses.find(({ connector }) => connector === 'accounts');
  assert.ok(accounts?.enabled);
  assert.equal(accounts.title, 'Accounts');
  assert.notEqual(accounts.selection, '');
  const gone = statuses.find(({ connector }) => connector === 'gone');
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
  const status = cli.status(t.signal);

  // Assert
  await assert.rejects(status, {
    name: 'ExitError',
    end: { exitCode: 1 },
    stderr: /EEXIST/,
  });
});

test('an abort stops the CLI process and rejects with the reason', async (t) => {
  // Arrange: a connector of the user that never finishes loading holds the
  // CLI at its start, after it wrote its pid. Nothing else holds a real CLI
  // run open until a test aborts it.
  await using home = await new TemporaryFiles().directory('cc-cli-', {
    files: {
      'Library/Application Support/Context Compiler/Connectors/hang/package.json':
        JSON.stringify({
          type: 'module',
          exports: './hang.ts',
          contextCompiler: { name: 'hang', title: 'Hang' },
        }),
      'Library/Application Support/Context Compiler/Connectors/hang/hang.ts': `
import { renameSync, writeFileSync } from 'node:fs';
writeFileSync(process.env.HOME + '/pid.part', String(process.pid));
renameSync(process.env.HOME + '/pid.part', process.env.HOME + '/pid');
await new Promise(() => setInterval(() => {}, 60_000));
`,
    },
  });
  const cli = new Cli(
    [process.execPath, entry, '--directory', join(home.path, 'store')],
    { HOME: home.path, PATH: path },
  );
  const controller = new AbortController();
  const reason = new Error('The window closed.');
  const status = cli.status(controller.signal);
  const pid = await poll(
    () =>
      readFile(join(home.path, 'pid'), 'utf8').then(
        Number,
        (error: unknown) => {
          if (
            Error.isError(error) &&
            'code' in error &&
            error.code === 'ENOENT'
          )
            return undefined;
          throw error;
        },
      ),
    { interval: 100, signal: t.signal, clock: globalThis },
  );

  // Act
  controller.abort(reason);

  // Assert
  await assert.rejects(status, (error) => error === reason);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});
