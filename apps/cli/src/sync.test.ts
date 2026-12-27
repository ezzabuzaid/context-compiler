import assert from 'node:assert/strict';
import { cp, mkdir, rm } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { ExitError } from '@zukhruf/process';
import { z } from 'zod';

import { Settings } from '@workspace/settings';

import { openCli } from './testing/open-cli.ts';

// A connector as a user writes one, in a folder of its own.
const photos = fileURLToPath(
  new URL(
    '../../../packages/connectors/manifest/src/fixtures/photos',
    import.meta.url,
  ),
);

const failed = z.object({
  kind: z.literal('failed'),
  error: z.string(),
  sameAsBefore: z.boolean(),
});

test('a sync whose claim file fails after one that could not load the connector does not answer that it failed as before, also with the words of an older failure', async (t) => {
  await using cli = await openCli(t.signal);
  const folder = join(
    cli.home,
    'Library/Application Support/Context Compiler/Connectors/photos',
  );
  await cp(photos, folder, { recursive: true });
  const enabled = await cli.run('enable', 'photos', '--json');
  if (enabled.exitCode !== 0) throw new ExitError('enable', enabled);
  using settings = new Settings(cli.directory);
  const [selection] = settings.enabled();
  assert.ok(selection);
  const claim = join(
    cli.directory,
    `${relative(settings.root, settings.directory(selection)).replaceAll(sep, '.')}.owner.lock`,
  );
  const outcome = async () => {
    const { stdout } = await cli.run('sync', '--json');
    return failed.parse(JSON.parse(stdout.slice(0, stdout.indexOf('\n'))));
  };

  // SQLite cannot open a folder.
  await mkdir(claim);
  const broken = await outcome();
  const stillBroken = await outcome();
  await rm(claim, { recursive: true });
  await rm(folder, { recursive: true });
  const gone = await outcome();
  const stillGone = await outcome();
  await rm(claim);
  await mkdir(claim);
  await cp(photos, folder, { recursive: true });
  const brokenAgain = await outcome();

  assert.match(gone.error, /photos.* could not be loaded/);
  assert.equal(brokenAgain.error, broken.error);
  assert.deepEqual(
    [broken, stillBroken, gone, stillGone, brokenAgain].map(
      ({ sameAsBefore }) => sameAsBefore,
    ),
    [false, true, false, true, false],
  );
});
