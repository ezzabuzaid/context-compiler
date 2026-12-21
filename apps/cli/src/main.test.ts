import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { TemporaryFiles } from '@zukhruf/fs';

// The built CLI, as the cli:start target and launchd run it.
const main = fileURLToPath(new URL('../dist/main.js', import.meta.url));

test('a watch that fails runs its cleanup before it exits 1', async () => {
  await using scratch = await new TemporaryFiles().directory('cli-main-');
  // A store with nothing selected: the watch reaches no warehouse.
  const cli = spawn(
    process.execPath,
    [main, '--directory', scratch.path, 'sync', 'watch', '--json'],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  try {
    let stdout = '';
    let stderr = '';
    cli.stdout.setEncoding('utf8');
    cli.stderr.setEncoding('utf8');
    cli.stderr.on('data', (chunk: string) => (stderr += chunk));
    const exited = once(cli, 'exit');
    // The watch shows that nothing is selected once its power helper runs.
    const unselected = Promise.withResolvers<void>();
    cli.stdout.on('data', (chunk: string) => {
      stdout += chunk;
      if (stdout.includes('"status":"unselected"')) unselected.resolve();
    });
    await Promise.race([
      unselected.promise,
      exited.then(() => assert.fail(`the CLI exited early: ${stderr}`)),
    ]);
    // The power helper's exit ends the whole watch with a failure.
    const { stdout: helper } = await promisify(execFile)('pgrep', [
      '-P',
      String(cli.pid),
      '-f',
      'zukhruf-power-events',
    ]);
    process.kill(Number(helper.trim()), 'SIGTERM');

    const [code, signal] = await exited;

    assert.deepEqual({ code, signal }, { code: 1, signal: null });
    assert.match(stderr, /error: zukhruf-power-events ended/);
    assert.match(stderr, /the cleanup finished/);
  } finally {
    if (cli.exitCode === null && cli.signalCode === null) cli.kill('SIGKILL');
  }
});
