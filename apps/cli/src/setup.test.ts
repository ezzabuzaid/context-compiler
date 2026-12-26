import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Settings } from '@workspace/settings';

import { openCli } from './testing/open-cli.ts';

test('setup that cannot clear the first selection saves the new one, says why and exits with 1', async (t) => {
  await using cli = await openCli(t.signal);
  await cli.loadThenOff();
  const everything = { connector: 'chrome', scope: {} };

  // Nothing listens on port 1, on either address of localhost.
  const away = await cli.run(
    ...['--warehouse', 'postgres://localhost:1/none'],
    ...['setup', '--connector', 'chrome', '--json'],
  );
  const back = await cli.run('setup', '--connector', 'chrome', '--json');

  using settings = new Settings(cli.directory);
  const saved = { ...everything, includeAttachments: true };
  assert.equal(away.exitCode, 1);
  const answer: unknown = JSON.parse(away.stdout);
  assert.deepEqual(settings.enabled(), [saved]);
  assert.partialDeepStrictEqual(answer, {
    connectors: [saved],
    uncleared: [{ connector: 'chrome' }],
  });
  assert.match(
    JSON.stringify(answer),
    /"error":"What Google Chrome loaded before could not be cleared, .*ECONNREFUSED/,
  );
  assert.equal(back.exitCode, 0, back.stderr);
  assert.deepEqual(JSON.parse(back.stdout), {
    connectors: [saved],
    uncleared: [],
  });
});
