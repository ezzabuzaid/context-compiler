import assert from 'node:assert/strict';
import { test } from 'node:test';

import { openCli } from './testing/open-cli.ts';

test('status in a terminal says in few words what each connector is narrowed to', async (t) => {
  await using cli = await openCli(t.signal);
  await cli.run(
    ...['setup', '--connector', 'books', '--connector', 'chrome'],
    ...['--collection', 'Default', '--since', '2026-01-01'],
    ...['--until', '2026-01-31', '--connector', 'calendar'],
    ...['--no-attachments', '--json'],
  );

  const status = await cli.terminal('', 'status');

  assert.equal(status.exitCode, 0, status.stderr);
  assert.match(status.stdout, /^Books .* everything\r?$/m);
  assert.match(
    status.stdout,
    /^Google Chrome .* profiles: 1, since 2026-01-01, until 2026-01-31\r?$/m,
  );
  assert.match(status.stdout, /^Calendar .* no attachments\r?$/m);
});
