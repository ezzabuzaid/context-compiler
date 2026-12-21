import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { stripVTControlCharacters } from 'node:util';

import { TemporaryFiles } from '@zukhruf/fs';
import { Command } from '@zukhruf/process';

// The app reads XDG_DATA_HOME once, at import, so its reader tests run in a
// child process that has a data folder of its own in its env; the child's
// report of each test shows in this run's output.
test('the reader tests pass with a data folder of their own', async (t) => {
  await using data = await new TemporaryFiles().directory('what-is-going-on-');
  // node:test marks its own test processes with NODE_TEST_CONTEXT, and a
  // node --test that inherits it skips its files as a recursive run.
  const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
  await using cases = await new Command(
    process.execPath,
    [
      '--test',
      '--test-reporter=spec',
      join(import.meta.dirname, 'testing/reader-cases.ts'),
    ],
    { env: { ...env, XDG_DATA_HOME: data.path }, clock: globalThis },
  ).start({ stdin: 'ignore', stderr: 'inherit', signal: t.signal });
  let report = '';
  for await (const line of cases.lines()) {
    report += `${line}\n`;
    process.stdout.write(`${line}\n`);
  }
  const end = await cases.ended;

  assert.deepEqual(end, { exitCode: 0 });
  assert.match(stripVTControlCharacters(report), /^ℹ tests [1-9]\d*$/m);
});
