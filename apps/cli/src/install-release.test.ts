import assert from 'node:assert/strict';
import { chmod, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { TemporaryFiles } from '@zukhruf/fs';
import { Command } from '@zukhruf/process';

const script = fileURLToPath(
  new URL('../scripts/install-release.sh', import.meta.url),
);

// GitHub cannot be made to hold a draft, a broken file or a lost connection
// for a test. This gh answers release view and release download as the real one
// does, with v2.0.0 as the latest release, and home/wrong names what is wrong.
const gh = `#!/bin/sh
wrong=$(cat "$HOME/wrong")
case "$2" in
  view)
    for tag; do :; done
    [ "$tag" != -- ] || tag=v2.0.0
    if [ "$wrong" = draft ]; then echo "$tag true"; else echo "$tag false"; fi ;;
  download)
    if [ "$wrong" = connection ]; then
      echo 'connection reset by peer' >&2
      exit 1
    fi
    zip="Context-Compiler-\${3#v}-arm64.zip"
    mkdir -p "$5"
    cd "$5"
    echo "the app of $3" > "$zip"
    shasum -a 256 "$zip" > "$zip.sha256"
    [ "$wrong" != sum ] || echo damage >> "$zip" ;;
esac
`;
// The real check passes only an app that Apple notarized, which a test cannot
// make. This one takes the app out of the zip of the tag, as the real one does.
const verifyRelease = `#!/bin/sh
mkdir -p apps/cli/out/macos
cp "apps/cli/out/release/Context-Compiler-\${1#v}-arm64.zip" apps/cli/out/macos/app
if [ "$(cat "$HOME/wrong")" = app ]; then
  echo 'Gatekeeper does not take the app for a notarized one.' >&2
  exit 1
fi
`;
// The real script replaces the user's app; install-app.test.ts tests it. This
// one writes down each app that it is given.
const installApp = `#!/bin/sh
cat apps/cli/out/macos/app >> "$HOME/installed"
`;

async function machine(
  wrong: 'nothing' | 'draft' | 'connection' | 'sum' | 'app',
) {
  const files = await new TemporaryFiles().directory('install-release-', {
    files: {
      'bin/gh': gh,
      'apps/cli/scripts/verify-release.sh': verifyRelease,
      'apps/cli/scripts/install-app.sh': installApp,
      'home/wrong': wrong,
      'home/installed': '',
    },
  });
  const at = (path: string) => join(files.path, path);
  await chmod(at('bin/gh'), 0o755);
  return {
    install: (version: readonly string[], signal: AbortSignal) =>
      new Command('/bin/sh', [script, ...version], {
        name: 'install-release.sh',
        cwd: files.path,
        env: { HOME: at('home'), PATH: `${at('bin')}:/usr/bin:/bin` },
        clock: globalThis,
      }).run({ signal }),
    installed: () => readFile(at('home/installed'), 'utf8'),
    [Symbol.asyncDispose]: () => files[Symbol.asyncDispose](),
  };
}

test('a release that passes its checks is installed once, with the app of its tag', async (t) => {
  await using mac = await machine('nothing');

  const run = await mac.install(['v1.2.3'], t.signal);

  assert.equal(run.exitCode, 0, run.stderr);
  assert.equal(await mac.installed(), 'the app of v1.2.3\n');
});

test('with no version, the latest release is installed', async (t) => {
  await using mac = await machine('nothing');

  const run = await mac.install([], t.signal);

  assert.equal(run.exitCode, 0, run.stderr);
  assert.equal(await mac.installed(), 'the app of v2.0.0\n');
});

test('a draft is refused and nothing is installed', async (t) => {
  await using mac = await machine('draft');

  const run = await mac.install(['v1.2.3'], t.signal);

  assert.equal(run.exitCode, 1);
  assert.match(run.stderr, /v1\.2\.3 is a draft/);
  assert.equal(await mac.installed(), '');
});

test('a download that fails installs nothing', async (t) => {
  await using mac = await machine('connection');

  const run = await mac.install(['v1.2.3'], t.signal);

  assert.equal(run.exitCode, 1);
  assert.match(run.stderr, /connection reset by peer/);
  assert.match(run.stderr, /The download of v1\.2\.3 failed/);
  assert.equal(await mac.installed(), '');
});

test('a download that does not match its SHA-256 is not installed', async (t) => {
  await using mac = await machine('sum');

  const run = await mac.install(['v1.2.3'], t.signal);

  assert.equal(run.exitCode, 1);
  assert.match(run.stderr, /does not match its SHA-256/);
  assert.equal(await mac.installed(), '');
});

test('an app that fails its checks is not installed', async (t) => {
  await using mac = await machine('app');

  const run = await mac.install(['v1.2.3'], t.signal);

  assert.equal(run.exitCode, 1);
  assert.match(run.stderr, /The app of v1\.2\.3 failed its checks/);
  assert.equal(await mac.installed(), '');
});
