import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { TemporaryFiles } from '@zukhruf/fs';
import { Command, ExitError } from '@zukhruf/process';

import { Settings } from '@workspace/settings';

// The built CLI, as the cli:start target and launchd run it.
const main = fileURLToPath(new URL('../dist/main.js', import.meta.url));

test('a watch that fails runs its cleanup before it exits 1', async (t) => {
  await using scratch = await new TemporaryFiles().directory('cli-main-');
  // A store with nothing selected: the watch reaches no warehouse. The watch
  // shows that nothing is selected once its power helper runs; a CLI that
  // ends before it rejects the start with its stderr.
  await using cli = await new Command(
    process.execPath,
    [main, '--directory', scratch.path, 'sync', 'watch', '--json'],
    { name: 'the CLI', env: process.env, clock: globalThis },
  ).start({
    stdin: 'ignore',
    ready: { line: /"status":"unselected"/ },
    signal: t.signal,
  });
  // The power helper's exit ends the whole watch with a failure.
  const helper = await new Command(
    'pgrep',
    ['-P', String(cli.pid), '-f', 'zukhruf-power-events'],
    { env: process.env, clock: globalThis },
  ).run();
  if (helper.exitCode !== 0) throw new ExitError('pgrep', helper);
  process.kill(Number(helper.stdout.trim()), 'SIGTERM');

  const end = await cli.ended;

  assert.deepEqual(end, { exitCode: 1 });
  assert.match(cli.stderrTail(), /error: zukhruf-power-events ended/);
  assert.match(cli.stderrTail(), /the cleanup finished/);
});

test('enable and disable print the selections as JSON, and connectors that two processes turn off at once are both off', async (t) => {
  await using scratch = await new TemporaryFiles().directory('cli-main-');
  // enable and disable change only the settings, so the CLI reaches no
  // warehouse. Its own HOME holds no user connector.
  const cli = async (...args: string[]): Promise<unknown> => {
    const run = await new Command(
      process.execPath,
      [main, '--directory', scratch.path, ...args, '--json'],
      {
        name: args.join(' '),
        env: { ...process.env, HOME: scratch.path },
        clock: globalThis,
      },
    ).run({ signal: t.signal });
    if (run.exitCode !== 0) throw new ExitError(args.join(' '), run);
    return JSON.parse(run.stdout);
  };
  const everything = (connector: string) => ({
    connector,
    scope: {},
    includeAttachments: true,
  });

  const on = await cli('enable', 'books', 'clock', 'notes');
  const off = await Promise.all([
    cli('disable', 'books'),
    cli('disable', 'clock'),
  ]);
  const left = await cli('enable', 'notes');

  using settings = new Settings(scratch.path);
  assert.deepEqual(on, {
    connectors: ['books', 'clock', 'notes'].map(everything),
  });
  assert.deepEqual(off, [
    { connectors: [everything('books')] },
    { connectors: [everything('clock')] },
  ]);
  assert.deepEqual(left, { connectors: [everything('notes')] });
  assert.deepEqual(settings.saved(), {
    enabled: [everything('notes')],
    disabled: [everything('books'), everything('clock')],
  });
});
