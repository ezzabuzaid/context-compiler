import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';

import { TemporaryFiles } from '@zukhruf/fs';
import { Command } from '@zukhruf/process';

import type { ConnectorStatus } from './imports.ts';

const entry = join(import.meta.dirname, '../dist/main.js');

test('status lists disabled connectors and keeps configuration separate from sync state', async (t) => {
  // Keep the shared store's Unix socket within macOS's 103-byte path limit.
  await using scratch = await new TemporaryFiles().directory('cli-status-', {
    parent: '/tmp',
  });
  const cli = (...args: string[]) =>
    new Command(process.execPath, [entry, ...args], {
      cwd: scratch.path,
      env: { ...process.env, HOME: scratch.path },
      clock: globalThis,
    }).run({ signal: t.signal });
  const status = async (): Promise<ConnectorStatus[]> => {
    const result = await cli('status', '--json');
    assert.equal(result.exitCode, 0, result.stderr);
    return JSON.parse(result.stdout);
  };

  const initial = await status();
  assert.ok(initial.some(({ connector }) => connector === 'notes'));
  assert.ok(initial.some(({ connector }) => connector === 'calendar'));
  assert.equal(
    new Set(initial.map(({ connector }) => connector)).size,
    initial.length,
  );
  for (const row of initial) {
    assert.equal(row.enabled, false);
    assert.equal(row.state, null);
    assert.equal(row.selection, null);
    assert.equal(row.database, null);
    assert.equal(row.completedAt, null);
    assert.equal(row.lastSuccessAt, null);
    assert.equal(row.currentAsOf, null);
    assert.equal(row.error, null);
    assert.deepEqual(row.streams, []);
  }

  const setup = await cli('setup', '--connector', 'notes', '--no-attachments');
  assert.equal(setup.exitCode, 0, setup.stderr);
  const selected = await status();
  assert.equal(selected.length, initial.length);
  assert.deepEqual(
    selected
      .filter(({ enabled }) => enabled)
      .map(({ connector, state }) => ({ connector, state })),
    [{ connector: 'notes', state: 'never' }],
  );
  assert.ok(
    selected
      .filter(({ enabled }) => !enabled)
      .every(({ state }) => state === null),
  );

  const rendered = spawnSync(
    '/usr/bin/expect',
    [
      '-c',
      `spawn -noecho {${process.execPath}} {${entry}} status; expect eof; lassign [wait] pid spawned failed status; exit $status`,
    ],
    {
      cwd: scratch.path,
      env: { ...process.env, HOME: scratch.path },
      encoding: 'utf8',
      timeout: 10_000,
    },
  );
  assert.equal(rendered.status, 0, rendered.stderr);
  assert.match(rendered.stdout, /Connector\s+Configuration\s+Sync/);
  assert.match(rendered.stdout, /Notes\s+enabled\s+never/);
  assert.match(rendered.stdout, /Calendar\s+disabled\s+—/);

  const replaced = await cli(
    'setup',
    '--connector',
    'contacts',
    '--no-attachments',
  );
  assert.equal(replaced.exitCode, 0, replaced.stderr);
  const changed = await status();
  assert.equal(changed.length, initial.length);
  assert.deepEqual(
    changed
      .filter(({ enabled }) => enabled)
      .map(({ connector, state }) => ({ connector, state })),
    [{ connector: 'contacts', state: 'never' }],
  );
  const notes = changed.find(({ connector }) => connector === 'notes');
  assert.equal(notes?.enabled, false);
  assert.equal(notes?.state, null);
});
