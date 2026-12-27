import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { poll } from '@zukhruf/async';
import { Client } from '@zukhruf/tcc';

import { Settings, openSettingsDatabase } from '@workspace/settings';

import { BackgroundWatch } from './background-watch.ts';
import { Installation, type Job } from './installation.ts';

// Its program dies before it can record its run.
class DyingInstallation extends Installation {
  readonly grantee = Client.executable('/usr/bin/false');

  job(): Job {
    return { ProgramArguments: ['/usr/bin/false'] };
  }

  helper(): never {
    throw new Error('This job starts no helper');
  }
}

// Each test has its own store, at the same path each time: the label of the
// job comes from that path, and launchd keeps each label that it once enabled.
function storeAt(name: string): string {
  const root = join(tmpdir(), `context-compiler-background-watch-${name}`);
  using database = openSettingsDatabase(root);
  Settings.declaration.apply(database, { rows: 'keep' });
  return root;
}

// Records runs that failed one after the other, long before this login, since
// a test cannot log the user out.
function crashBeforeLogin(root: string): void {
  using settings = new Settings(root);
  for (const pid of [1, 2, 3])
    settings.watchRuns.started({
      pid,
      startedAt: `2001-01-01T10:00:0${pid}.000Z`,
    });
}

async function untilExited(
  watch: BackgroundWatch,
  signal: AbortSignal,
): Promise<void> {
  await poll(
    async () => {
      const state = await watch.state(signal);
      return state.kind === 'starting' && state.lastExit === null
        ? undefined
        : state;
    },
    { interval: 100, clock: globalThis, signal },
  );
}

test('a job that dies before it records its run says how it ended, and no time of a run from before the login', async (t) => {
  const root = storeAt('unrecorded');
  const watch = new BackgroundWatch(
    root,
    new DyingInstallation(),
    globalThis,
    {},
  );
  try {
    await watch.start(t.signal);
    await untilExited(watch, t.signal);
    crashBeforeLogin(root);

    const state = await watch.state(t.signal);

    assert.deepEqual(state, {
      kind: 'starting',
      lastExit: { kind: 'code', code: 1 },
      log: watch.log,
    });
  } finally {
    await watch.stop();
    await rm(root, { recursive: true });
  }
});

test('a job that crashes after a login crashes since its first run after it, not since a run from before', async (t) => {
  const root = storeAt('recorded');
  const watch = new BackgroundWatch(
    root,
    new DyingInstallation(),
    globalThis,
    {},
  );
  try {
    await watch.start(t.signal);
    await untilExited(watch, t.signal);
    crashBeforeLogin(root);
    const before = new Date().toISOString();

    // Stands for the run that records itself and dies: the job's program is
    // not this code.
    using _run = watch.began();
    const state = await watch.state(t.signal);

    assert.strictEqual(state.kind, 'crashing');
    assert.ok(state.since >= before, `since ${state.since}`);
  } finally {
    await watch.stop();
    await rm(root, { recursive: true });
  }
});
