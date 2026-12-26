import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Settings } from '@workspace/settings';

import { openCli } from './testing/open-cli.ts';

test('delete --data removes the rows that --dry-run counted, and leaves the selection of the connector, which stays off', async (t) => {
  await using cli = await openCli(t.signal);
  await cli.loadThenOff();

  const counted = await cli.run(
    ...['delete', 'chrome', '--data', '--dry-run', '--json'],
  );
  const deleted = await cli.run('delete', 'chrome', '--data', '--json');
  const left = await cli.rows();

  using settings = new Settings(cli.directory);
  assert.equal(counted.exitCode, 0, counted.stderr);
  assert.equal(deleted.exitCode, 0, deleted.stderr);
  const answer: unknown = JSON.parse(counted.stdout);
  assert.deepEqual(JSON.parse(deleted.stdout), answer);
  assert.match(
    JSON.stringify(answer),
    /^\{"connector":"chrome","rows":[1-9]\d*\}$/,
  );
  assert.equal(left, 0);
  assert.deepEqual(settings.saved(), {
    enabled: [],
    disabled: [
      {
        connector: 'chrome',
        scope: { collectionIds: ['Default'] },
        includeAttachments: true,
      },
    ],
  });
});

test('delete refuses a connector that is on, and one that is not asked for its data', async (t) => {
  await using cli = await openCli(t.signal);
  await cli.loadThenOff();
  const stored = await cli.rows();
  await cli.run('enable', 'chrome', '--json');

  const on = await cli.run('delete', 'chrome', '--data', '--json');
  await cli.run('disable', 'chrome', '--json');
  const bare = await cli.run('delete', 'chrome', '--json');

  assert.equal(on.exitCode, 1);
  assert.match(on.stdout, /^\{"error":".*\bon\b.*"\}\n$/);
  assert.equal(bare.exitCode, 1);
  assert.match(bare.stdout, /^\{"error":".*--data.*"\}\n$/);
  assert.equal(await cli.rows(), stored);
});

test('delete asks a person in a terminal once, and deletes only after a yes', async (t) => {
  await using cli = await openCli(t.signal);
  await cli.loadThenOff();
  const stored = await cli.rows();

  const declined = await cli.terminal('n', 'delete', 'chrome', '--data');
  const afterNo = await cli.rows();
  const accepted = await cli.terminal('y', 'delete', 'chrome', '--data');
  const afterYes = await cli.rows();

  assert.match(
    declined.stdout,
    new RegExp(`Delete ${stored} rows? of Google Chrome`),
  );
  assert.match(declined.stdout, /Nothing was deleted/);
  assert.equal(declined.exitCode, 130);
  assert.equal(afterNo, stored);
  assert.match(
    accepted.stdout,
    new RegExp(`Deleted ${stored} rows? of Google Chrome`),
  );
  assert.equal(accepted.exitCode, 0);
  assert.equal(afterYes, 0);
});

test('delete says why when the warehouse is away, and keeps the data', async (t) => {
  await using cli = await openCli(t.signal);
  await cli.loadThenOff();
  const stored = await cli.rows();

  // Nothing listens on port 1, on either address of localhost.
  const away = await cli.run(
    ...['--warehouse', 'postgres://localhost:1/none'],
    ...['delete', 'chrome', '--data', '--json'],
  );

  assert.equal(away.exitCode, 1);
  assert.match(away.stdout, /^\{"error":".*ECONNREFUSED.*"\}\n$/);
  assert.equal(await cli.rows(), stored);
});
