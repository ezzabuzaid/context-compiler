import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { TemporaryFiles } from '@zukhruf/fs';
import { Command, ExitError } from '@zukhruf/process';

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
