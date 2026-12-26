import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, readlink, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { TemporaryFiles } from '@zukhruf/fs';
import { Command } from '@zukhruf/process';

const script = fileURLToPath(
  new URL('../scripts/install-app.sh', import.meta.url),
);

// The script replaces the user's app and starts his background job, so a test
// cannot run it for real. launchctl, lsappinfo, open and the CLI of each
// version are programs that keep their state in a throwaway home and write
// what they were asked to home/calls.
const launchctl = `#!/bin/sh
[ ! -e "$HOME/watching" ] || echo '1 0 com.ezzabuzaid.context-compiler.sync-watch.0'
`;
const lsappinfo = `#!/bin/sh
[ "$1" = find ] || [ ! -e "$HOME/pid" ] || echo "pid = $(cat "$HOME/pid")"
`;
const open = `#!/bin/sh
echo "open $(cat "$2/version")" >> "$HOME/calls"
`;
const cli = (version: string) => `#!/bin/sh
echo "${version} $*" >> "$HOME/calls"
case "$*" in
  'sync watch stop') rm -f "$HOME/watching" ;;
  'sync watch start') touch "$HOME/watching" ;;
  'warehouse apply')
    if [ -e "$HOME/refuses" ]; then
      echo 'error: the table has 3 rows' >&2
      exit 1
    fi ;;
esac
`;

const installed = 'home/Applications/Context Compiler.app';
const built = 'apps/cli/out/macos/Context Compiler.app';
const program = 'Contents/MacOS/context-compiler';

async function machine(home: Readonly<Record<string, string>>) {
  const files = await new TemporaryFiles().directory('install-app-', {
    files: {
      'bin/launchctl': launchctl,
      'bin/lsappinfo': lsappinfo,
      'bin/open': open,
      [`${installed}/version`]: 'old',
      [`${installed}/${program}`]: cli('old'),
      [`${built}/version`]: 'new',
      [`${built}/${program}`]: cli('new'),
      ...home,
    },
  });
  const at = (path: string) => join(files.path, path);
  for (const path of [
    'bin/launchctl',
    'bin/lsappinfo',
    'bin/open',
    `${installed}/${program}`,
    `${built}/${program}`,
  ])
    await chmod(at(path), 0o755);
  await mkdir(at('home/.local/bin'), { recursive: true });
  const link = at('home/.local/bin/context-compiler');
  await symlink(at(`${installed}/${program}`), link);
  return {
    install: (signal: AbortSignal) =>
      new Command('/bin/sh', [script], {
        name: 'install-app.sh',
        cwd: files.path,
        env: { HOME: at('home'), PATH: `${at('bin')}:/usr/bin:/bin` },
        clock: globalThis,
      }).run({ signal }),
    calls: async () =>
      (await readFile(at('home/calls'), 'utf8')).trim().split('\n'),
    version: () => readFile(at(`${installed}/version`), 'utf8'),
    linked: async () =>
      (await readlink(link)) === at(`${installed}/${program}`),
    [Symbol.asyncDispose]: () => files[Symbol.asyncDispose](),
  };
}

test('an install updates the warehouse from the new version between the stop of the old watch and the start of the new one', async (t) => {
  await using mac = await machine({ 'home/watching': '' });

  const run = await mac.install(t.signal);

  assert.equal(run.exitCode, 0, run.stderr);
  assert.deepEqual(await mac.calls(), [
    'old sync watch stop',
    'new warehouse apply',
    'new sync watch start',
    'open new',
  ]);
  assert.equal(await mac.version(), 'new');
  assert.ok(await mac.linked());
});

test('an install with the background watch off updates the warehouse before the app opens, and leaves the watch off', async (t) => {
  await using mac = await machine({});

  const run = await mac.install(t.signal);

  assert.equal(run.exitCode, 0, run.stderr);
  assert.deepEqual(await mac.calls(), [
    'old sync watch stop',
    'new warehouse apply',
    'open new',
  ]);
  assert.equal(await mac.version(), 'new');
});

test('an install whose warehouse update is refused fails with its message, keeps the old app and runs again what ran', async (t) => {
  await using app = await new Command('/bin/sleep', ['60'], {
    env: {},
    clock: globalThis,
  }).start({ signal: t.signal });
  await using mac = await machine({
    'home/watching': '',
    'home/refuses': '',
    'home/pid': String(app.pid),
  });

  const run = await mac.install(t.signal);

  assert.equal(run.exitCode, 1);
  assert.match(run.stderr, /error: the table has 3 rows/);
  assert.deepEqual(await app.ended, { signal: 'SIGTERM' });
  assert.deepEqual(await mac.calls(), [
    'old sync watch stop',
    'new warehouse apply',
    'old sync watch start',
    'open old',
  ]);
  assert.equal(await mac.version(), 'old');
  assert.ok(await mac.linked());
});

test('an install that is refused while neither the watch nor the app ran starts neither', async (t) => {
  await using mac = await machine({ 'home/refuses': '' });

  const run = await mac.install(t.signal);

  assert.equal(run.exitCode, 1);
  assert.deepEqual(await mac.calls(), [
    'old sync watch stop',
    'new warehouse apply',
  ]);
  assert.equal(await mac.version(), 'old');
});
