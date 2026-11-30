import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

import { TemporaryFiles } from '@zukhruf/fs';
import { Command } from '@zukhruf/process';

import { Settings } from '@workspace/settings';

test('the CLI saves an installed model in its chosen directory, rejects unknown models and can turn it off', async (t) => {
  await using scratch = await new TemporaryFiles().directory(
    'cli-transcription-',
  );
  const snapshot = join(
    scratch.path,
    '.cache/huggingface/hub/models--ggerganov--whisper.cpp/snapshots/a1',
  );
  await mkdir(snapshot, { recursive: true });
  // A whisper.cpp model's magic is enough for discovery to list the model;
  // its engine fails to load these bytes and exits.
  await writeFile(join(snapshot, 'ggml-small.bin'), 'lmgg');
  const directory = join(scratch.path, 'imports');
  const run = (id: string) =>
    new Command(
      process.execPath,
      [
        join(import.meta.dirname, '../dist/main.js'),
        '--directory',
        directory,
        '--transcription-model',
        id,
        'status',
      ],
      { env: { ...process.env, HOME: scratch.path }, clock: globalThis },
    ).run({ signal: t.signal });
  const enabled = await run('ggml-small.bin');
  assert.equal(enabled.exitCode, 0, enabled.stderr);
  using settings = new Settings(directory);
  assert.equal(settings.transcription(), 'ggml-small.bin');
  assert.equal((await run('missing')).exitCode, 1);
  assert.equal(settings.transcription(), 'ggml-small.bin');
  const disabled = await run('off');
  assert.equal(disabled.exitCode, 0, disabled.stderr);
  assert.equal(settings.transcription(), null);
});
