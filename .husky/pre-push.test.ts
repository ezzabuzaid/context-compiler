import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { TemporaryFiles } from '@zukhruf/fs';
import { prePush } from '@zukhruf/git-hooks/testing';
import { Command, ExitError } from '@zukhruf/process';

import { FollowElt } from './follow-elt.ts';
import { NewestElectron } from './newest-electron.ts';

const absent = '0'.repeat(40);

// Runs a command in `cwd` to an exit code of 0, and gives its stdout.
async function run(file: string, args: readonly string[], cwd: string) {
  const ran = await new Command(file, args, {
    cwd,
    env: process.env,
    clock: globalThis,
  }).run();
  if (ran.exitCode !== 0) throw new ExitError(file, ran);
  return ran.stdout;
}

async function git(root: string, ...args: string[]) {
  return (await run('git', args, root)).trim();
}

async function write(path: string, content: unknown) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(
    path,
    typeof content === 'string'
      ? content
      : `${JSON.stringify(content, null, 2)}\n`,
  );
}

// A repo at `<folder>/cc` that pins and locks each @zukhruf package of
// `ours`, committed on main, and a sibling `<folder>/elt` that installs each
// package of `elt` (none when `elt` is undefined).
async function checkout(
  folder: string,
  {
    ours,
    elt,
  }: {
    readonly ours: Readonly<Record<string, string>>;
    readonly elt: Readonly<Record<string, string>> | undefined;
  },
) {
  const root = join(folder, 'cc');
  const installed = Object.entries(ours);
  const dependencies = Object.fromEntries(
    installed.map(([name, version]) => [name, `^${version}`]),
  );
  await write(join(root, 'package.json'), {
    name: 'cc',
    private: true,
    dependencies,
  });
  await write(join(root, 'package-lock.json'), {
    name: 'cc',
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': {
        name: 'cc',
        dependencies,
      },
      ...Object.fromEntries(
        installed.map(([name, version]) => [
          `node_modules/${name}`,
          { version, license: 'MIT' },
        ]),
      ),
    },
  });
  for (const [name, version] of Object.entries(elt ?? {}))
    await write(join(folder, 'elt', 'node_modules', name, 'package.json'), {
      name,
      version,
    });
  await commitAll(root);
  return { root, head: await git(root, 'rev-parse', 'HEAD') };
}

async function commitAll(root: string) {
  await git(root, 'init', '--quiet', '--initial-branch=main');
  await git(root, 'config', 'user.name', 'test');
  await git(root, 'config', 'user.email', 'test@example.com');
  await git(root, 'config', 'commit.gpgsign', 'false');
  await git(root, 'add', '--all');
  await git(root, 'commit', '--quiet', '--message', 'initial');
}

function push(
  root: string,
  input: string,
  step: FollowElt | NewestElectron = new FollowElt({ root }),
) {
  return prePush(
    {
      root,
      environment: process.env,
      remote: { name: 'origin', url: join(root, '..', 'remote.git') },
      input,
    },
    [step],
  );
}

function sendingMain(head: string) {
  return `refs/heads/main ${head} refs/heads/main ${absent}\n`;
}

interface Release {
  readonly manifest: object;
  readonly published: string;
}

// npm cannot install a version that no registry serves, and the public
// registry cannot serve made-up releases, so the bump tests run npm against
// this stand-in: an HTTP registry that serves the packuments and the
// tarballs (made by npm pack) of the versions the test publishes, each with
// the time it was published, as npm's `time` field gives it.
async function registry(folder: string) {
  const packuments = new Map<string, Map<string, Release>>();
  const tarballs = new Map<string, Buffer>();
  const server = createServer((request, response) => {
    const path = decodeURIComponent(
      new URL(request.url ?? '/', 'http://registry').pathname,
    ).slice(1);
    const tarball = tarballs.get(path);
    const versions = packuments.get(path);
    if (tarball !== undefined) {
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.end(tarball);
    } else if (versions === undefined) {
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end('{"error":"not found"}');
    } else {
      const published = [...versions.values()].map(
        ({ published }) => published,
      );
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          name: path,
          'dist-tags': {
            latest: [...versions.keys()].findLast((key) => !key.includes('-')),
          },
          versions: Object.fromEntries(
            [...versions].map(([version, { manifest }]) => [version, manifest]),
          ),
          time: {
            created: published.at(0),
            modified: published.at(-1),
            ...Object.fromEntries(
              [...versions].map(([version, { published }]) => [
                version,
                published,
              ]),
            ),
          },
        }),
      );
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string')
    throw new Error('the registry listens on no TCP port');
  const url = `http://127.0.0.1:${address.port}/`;
  return {
    url,
    async publish(
      name: string,
      version: string,
      {
        fields = {},
        files = {},
      }: {
        readonly fields?: object;
        readonly files?: Readonly<Record<string, string>>;
      } = {},
    ) {
      const source = join(folder, 'packages', name, version);
      const manifest = { name, version, license: 'MIT', ...fields };
      await write(join(source, 'package.json'), manifest);
      for (const [path, text] of Object.entries(files))
        await write(join(source, path), text);
      const filename = (
        await run('npm', ['pack', '--pack-destination', source], source)
      ).trim();
      const tarball = await readFile(join(source, filename));
      const file = `-/${filename}`;
      tarballs.set(file, tarball);
      const versions = packuments.get(name) ?? new Map<string, Release>();
      versions.set(version, {
        manifest: {
          ...manifest,
          dist: {
            tarball: `${url}${file}`,
            shasum: hash('sha1', tarball),
            integrity: `sha512-${hash('sha512', tarball, 'base64')}`,
          },
        },
        published: new Date().toISOString(),
      });
      packuments.set(name, versions);
    },
    [Symbol.asyncDispose]: () => server[Symbol.asyncDispose](),
  };
}

test('the step passes and changes nothing when this repo installs the @zukhruf version of elt', async () => {
  // Arrange
  await using folder = await new TemporaryFiles().directory('follow-elt-');
  const { root, head } = await checkout(folder.path, {
    ours: { '@zukhruf/x': '0.8.2', '@zukhruf/only-here': '0.8.2' },
    elt: { '@zukhruf/x': '0.8.2', '@zukhruf/only-elt': '0.8.2' },
  });

  // Act
  const outcomes = await push(root, sendingMain(head));

  // Assert
  assert.deepEqual(outcomes, [
    { kind: 'pass', message: '@zukhruf packages are at 0.8.2, as in ../elt' },
  ]);
  assert.equal(await git(root, 'rev-parse', 'HEAD'), head);
  assert.equal(await git(root, 'status', '--porcelain'), '');
});

test('the step skips when ../elt installs no @zukhruf package', async () => {
  // Arrange
  await using folder = await new TemporaryFiles().directory('follow-elt-');
  const { root, head } = await checkout(folder.path, {
    ours: { '@zukhruf/x': '0.8.1' },
    elt: undefined,
  });

  // Act
  const outcomes = await push(root, sendingMain(head));

  // Assert
  assert.deepEqual(outcomes, [
    {
      kind: 'skip',
      message:
        'skipped: ../elt has no node_modules/@zukhruf, so there is nothing to follow',
    },
  ]);
});

test('the step skips when the push does not send the checked-out branch at HEAD', async () => {
  // Arrange
  await using folder = await new TemporaryFiles().directory('follow-elt-');
  const { root, head } = await checkout(folder.path, {
    ours: { '@zukhruf/x': '0.8.1' },
    elt: { '@zukhruf/x': '0.8.2' },
  });
  await git(root, 'branch', 'other');

  // Act
  const outcomes = await push(
    root,
    `refs/heads/other ${head} refs/heads/other ${absent}\n`,
  );

  // Assert
  assert.deepEqual(outcomes, [
    {
      kind: 'skip',
      message: `skipped: the push does not send main at HEAD (${head.slice(0, 7)})`,
    },
  ]);
});

test('the step fails and says elt is behind when this repo installs a newer @zukhruf', async () => {
  // Arrange
  await using folder = await new TemporaryFiles().directory('follow-elt-');
  const { root, head } = await checkout(folder.path, {
    ours: { '@zukhruf/x': '0.8.10' },
    elt: { '@zukhruf/x': '0.8.9' },
  });

  // Act
  const [outcome] = await push(root, sendingMain(head));

  // Assert
  assert.equal(outcome?.kind, 'fail');
  assert.equal(
    outcome.message,
    [
      'elt is behind: ../elt installs @zukhruf 0.8.9, and this repo installs',
      '  @zukhruf/x 0.8.10',
      'pull elt and run npm install in ../elt to bring it level, then push again',
    ].join('\n'),
  );
  assert.equal(await git(root, 'status', '--porcelain'), '');
});

test('the step fails and names each version when elt installs more than one @zukhruf version', async () => {
  // Arrange
  await using folder = await new TemporaryFiles().directory('follow-elt-');
  const { root, head } = await checkout(folder.path, {
    ours: { '@zukhruf/x': '0.8.2', '@zukhruf/y': '0.8.2' },
    elt: { '@zukhruf/x': '0.8.2', '@zukhruf/y': '0.8.1' },
  });

  // Act
  const [outcome] = await push(root, sendingMain(head));

  // Assert
  assert.equal(outcome?.kind, 'fail');
  assert.equal(
    outcome.message,
    [
      '../elt installs more than one @zukhruf version, so there is no one version to follow:',
      '  0.8.2: @zukhruf/x',
      '  0.8.1: @zukhruf/y',
      'pull elt and run npm install in ../elt to bring them level, then push again',
    ].join('\n'),
  );
});

test('the step fails and touches no file when a manifest it would move has changes that are not committed', async () => {
  // Arrange
  await using folder = await new TemporaryFiles().directory('follow-elt-');
  const { root, head } = await checkout(folder.path, {
    ours: { '@zukhruf/x': '0.8.1' },
    elt: { '@zukhruf/x': '0.8.2' },
  });
  const manifest = join(root, 'package.json');
  const edited = (await readFile(manifest, 'utf8')).replace(
    '"private": true',
    '"private": true,\n  "description": "a peer is editing this"',
  );
  await writeFile(manifest, edited);
  const lockfile = await readFile(join(root, 'package-lock.json'), 'utf8');

  // Act
  const [outcome] = await push(root, sendingMain(head));

  // Assert
  assert.equal(outcome?.kind, 'fail');
  assert.equal(
    outcome.message,
    [
      '@zukhruf is behind 0.8.2, the version ../elt installs, but these files have changes that are not committed, so nothing moved:',
      '   M package.json',
      'when their owner commits them, push again',
    ].join('\n'),
  );
  assert.equal(await readFile(manifest, 'utf8'), edited);
  assert.equal(
    await readFile(join(root, 'package-lock.json'), 'utf8'),
    lockfile,
  );
  assert.equal(await git(root, 'rev-parse', 'HEAD'), head);
});

test('the step moves every @zukhruf pin to the version of elt, installs, commits, and stops the push once', async () => {
  // Arrange
  await using folder = await new TemporaryFiles().directory('follow-elt-');
  await using npm = await registry(folder.path);
  await npm.publish('@zukhruf/x', '0.8.1');
  await npm.publish('@zukhruf/y', '0.8.1');
  const root = join(folder.path, 'cc');
  await write(join(root, 'package.json'), {
    name: 'cc',
    private: true,
    workspaces: ['packages/*'],
    dependencies: { '@zukhruf/x': '^0.8.1' },
  });
  await write(join(root, 'packages', 'a', 'package.json'), {
    name: 'a',
    version: '0.0.0',
    dependencies: { '@zukhruf/y': '^0.8.1' },
  });
  await write(
    join(root, '.npmrc'),
    `@zukhruf:registry=${npm.url}\ncache=${join(folder.path, 'npm-cache')}\nupdate-notifier=false\n`,
  );
  await write(join(root, '.gitignore'), 'node_modules\n');
  await run('npm', ['install', '--no-audit', '--no-fund'], root);
  await commitAll(root);
  await npm.publish('@zukhruf/x', '0.8.2');
  await npm.publish('@zukhruf/y', '0.8.2');
  await write(
    join(folder.path, 'elt', 'node_modules', '@zukhruf', 'x', 'package.json'),
    { name: '@zukhruf/x', version: '0.8.2' },
  );

  // Act
  const [outcome] = await push(
    root,
    sendingMain(await git(root, 'rev-parse', 'HEAD')),
  );

  // Assert
  const head = await git(root, 'rev-parse', 'HEAD');
  assert.deepEqual(outcome, {
    kind: 'fail',
    message: `moved @zukhruf to 0.8.2 in ${head.slice(0, 7)}; push again`,
  });
  assert.equal(
    await git(root, 'log', '-1', '--format=%s'),
    'chore(deps): @zukhruf follows elt to 0.8.2',
  );
  assert.deepEqual(
    (await git(root, 'show', '--name-only', '--format=', 'HEAD')).split('\n'),
    ['package-lock.json', 'package.json', 'packages/a/package.json'],
  );
  assert.equal(await git(root, 'status', '--porcelain'), '');
  assert.partialDeepStrictEqual(
    JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8')),
    {
      packages: {
        'node_modules/@zukhruf/x': { version: '0.8.2' },
        'node_modules/@zukhruf/y': { version: '0.8.2' },
        '': { dependencies: { '@zukhruf/x': '^0.8.2' } },
        'packages/a': { dependencies: { '@zukhruf/y': '^0.8.2' } },
      },
    },
  );
  assert.deepEqual(await push(root, sendingMain(head)), [
    { kind: 'pass', message: '@zukhruf packages are at 0.8.2, as in ../elt' },
  ]);
});

test('a push that sends no commit follows elt when main is level with its remote-tracking ref', async () => {
  // Arrange
  await using folder = await new TemporaryFiles().directory('follow-elt-');
  await using npm = await registry(folder.path);
  await npm.publish('@zukhruf/x', '0.8.1');
  const root = join(folder.path, 'cc');
  await write(join(root, 'package.json'), {
    name: 'cc',
    private: true,
    dependencies: { '@zukhruf/x': '^0.8.1' },
  });
  await write(
    join(root, '.npmrc'),
    `@zukhruf:registry=${npm.url}\ncache=${join(folder.path, 'npm-cache')}\nupdate-notifier=false\n`,
  );
  await write(join(root, '.gitignore'), 'node_modules\n');
  await run('npm', ['install', '--no-audit', '--no-fund'], root);
  await commitAll(root);
  await git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  await npm.publish('@zukhruf/x', '0.8.2');
  await write(
    join(folder.path, 'elt', 'node_modules', '@zukhruf', 'x', 'package.json'),
    { name: '@zukhruf/x', version: '0.8.2' },
  );

  // Act
  const [outcome] = await push(root, '');

  // Assert
  const head = await git(root, 'rev-parse', 'HEAD');
  assert.deepEqual(outcome, {
    kind: 'fail',
    message: `moved @zukhruf to 0.8.2 in ${head.slice(0, 7)}; push again`,
  });
  assert.equal(
    await git(root, 'log', '-1', '--format=%s'),
    'chore(deps): @zukhruf follows elt to 0.8.2',
  );
  assert.equal(await git(root, 'status', '--porcelain'), '');
  assert.deepEqual(await push(root, sendingMain(head)), [
    { kind: 'pass', message: '@zukhruf packages are at 0.8.2, as in ../elt' },
  ]);
});

test('a push that sends no commit skips when main is ahead of its remote-tracking ref', async () => {
  // Arrange
  await using folder = await new TemporaryFiles().directory('follow-elt-');
  const { root } = await checkout(folder.path, {
    ours: { '@zukhruf/x': '0.8.1' },
    elt: { '@zukhruf/x': '0.8.2' },
  });
  await git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  await git(root, 'commit', '--quiet', '--allow-empty', '--message', 'local');

  // Act
  const outcomes = await push(root, '');

  // Assert
  assert.deepEqual(outcomes, [
    {
      kind: 'skip',
      message:
        'skipped: the push sends no commit, and main is 1 commit ahead of origin/main',
    },
  ]);
  assert.equal(await git(root, 'log', '-1', '--format=%s'), 'local');
  assert.equal(await git(root, 'status', '--porcelain'), '');
});

test('the step installs the version of elt, not a newer release that the registry published after it', async () => {
  // Arrange
  await using folder = await new TemporaryFiles().directory('follow-elt-');
  await using npm = await registry(folder.path);
  await npm.publish('@zukhruf/x', '0.8.1');
  await npm.publish('@zukhruf/y', '0.8.1');
  const root = join(folder.path, 'cc');
  await write(join(root, 'package.json'), {
    name: 'cc',
    private: true,
    dependencies: { '@zukhruf/x': '^0.8.1', '@zukhruf/y': '^0.8.1' },
  });
  await write(
    join(root, '.npmrc'),
    `@zukhruf:registry=${npm.url}\ncache=${join(folder.path, 'npm-cache')}\nupdate-notifier=false\n`,
  );
  await write(join(root, '.gitignore'), 'node_modules\n');
  await run('npm', ['install', '--no-audit', '--no-fund'], root);
  await commitAll(root);
  await npm.publish('@zukhruf/x', '0.8.2');
  await npm.publish('@zukhruf/y', '0.8.2');
  await npm.publish('@zukhruf/x', '0.8.3');
  await npm.publish('@zukhruf/y', '0.8.3');
  await write(
    join(folder.path, 'elt', 'node_modules', '@zukhruf', 'x', 'package.json'),
    { name: '@zukhruf/x', version: '0.8.2' },
  );

  // Act
  const [outcome] = await push(
    root,
    sendingMain(await git(root, 'rev-parse', 'HEAD')),
  );

  // Assert
  const head = await git(root, 'rev-parse', 'HEAD');
  assert.deepEqual(outcome, {
    kind: 'fail',
    message: `moved @zukhruf to 0.8.2 in ${head.slice(0, 7)}; push again`,
  });
  assert.partialDeepStrictEqual(
    JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8')),
    {
      packages: {
        'node_modules/@zukhruf/x': { version: '0.8.2' },
        'node_modules/@zukhruf/y': { version: '0.8.2' },
      },
    },
  );
});

test('the push goes on, and no file changes, while a package of the version of elt is still reaching npm', async () => {
  // Arrange
  await using folder = await new TemporaryFiles().directory('follow-elt-');
  await using npm = await registry(folder.path);
  await npm.publish('@zukhruf/x', '0.8.1');
  await npm.publish('@zukhruf/y', '0.8.1');
  const root = join(folder.path, 'cc');
  await write(join(root, 'package.json'), {
    name: 'cc',
    private: true,
    dependencies: { '@zukhruf/x': '^0.8.1', '@zukhruf/y': '^0.8.1' },
  });
  await write(
    join(root, '.npmrc'),
    `@zukhruf:registry=${npm.url}\ncache=${join(folder.path, 'npm-cache')}\nupdate-notifier=false\n`,
  );
  await write(join(root, '.gitignore'), 'node_modules\n');
  await run('npm', ['install', '--no-audit', '--no-fund'], root);
  await commitAll(root);
  await npm.publish('@zukhruf/x', '0.8.2');
  await write(
    join(folder.path, 'elt', 'node_modules', '@zukhruf', 'x', 'package.json'),
    { name: '@zukhruf/x', version: '0.8.2' },
  );
  const head = await git(root, 'rev-parse', 'HEAD');

  // Act
  const outcomes = await push(root, sendingMain(head));

  // Assert
  assert.deepEqual(outcomes, [
    {
      kind: 'skip',
      message:
        'skipped: @zukhruf 0.8.2 is still reaching npm; the next push takes it',
    },
  ]);
  assert.equal(await git(root, 'rev-parse', 'HEAD'), head);
  assert.equal(await git(root, 'status', '--porcelain'), '');
});

// A repo whose apps/desktop pins electron 45.0.0, installed from `npm` and
// committed on main. Its nx is a stand-in, because the real one would need
// this whole workspace: it writes its arguments and the electron it finds
// installed to checked.log, and fails on an electron whose manifest says that
// it breaks the app.
async function desktopApp(
  folder: string,
  npm: Awaited<ReturnType<typeof registry>>,
) {
  await npm.publish('electron', '45.0.0');
  await npm.publish('nx', '1.0.0', {
    fields: { bin: { nx: 'nx.js' } },
    files: {
      'nx.js': `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs');
const electron = JSON.parse(readFileSync('node_modules/electron/package.json', 'utf8'));
appendFileSync('checked.log', process.argv.slice(2).join(' ') + ' on ' + electron.version + '\\n');
if (electron.breaksTheApp) {
  console.error('desktop:e2e failed');
  process.exit(1);
}
`,
    },
  });
  const root = join(folder, 'cc');
  await write(join(root, 'package.json'), {
    name: 'cc',
    private: true,
    workspaces: ['apps/*'],
    devDependencies: { nx: '1.0.0' },
  });
  await write(join(root, 'apps', 'desktop', 'package.json'), {
    name: '@workspace/desktop',
    version: '0.0.0',
    dependencies: { electron: '45.0.0' },
  });
  await write(
    join(root, '.npmrc'),
    `registry=${npm.url}\ncache=${join(folder, 'npm-cache')}\nupdate-notifier=false\nfetch-retries=0\n`,
  );
  await write(join(root, '.gitignore'), 'node_modules\nchecked.log\n');
  await run('npm', ['install', '--no-audit', '--no-fund'], root);
  await commitAll(root);
  return { root, head: await git(root, 'rev-parse', 'HEAD') };
}

async function assertInstalledElectron(root: string, version: string) {
  assert.partialDeepStrictEqual(
    JSON.parse(
      await readFile(join(root, 'node_modules/electron/package.json'), 'utf8'),
    ),
    { version },
  );
}

test('a newer stable electron moves the pin and the lockfile, is checked on the app, and stops the push once', async () => {
  // Arrange
  await using folder = await new TemporaryFiles().directory('electron-');
  await using npm = await registry(folder.path);
  const { root, head } = await desktopApp(folder.path, npm);
  await npm.publish('electron', '46.0.0');
  const step = new NewestElectron({ root });

  // Act
  const [outcome] = await push(root, sendingMain(head), step);

  // Assert
  const moved = await git(root, 'rev-parse', 'HEAD');
  assert.deepEqual(outcome, {
    kind: 'fail',
    message: `moved electron to 46.0.0 in ${moved.slice(0, 7)}; push again`,
  });
  assert.equal(
    await readFile(join(root, 'checked.log'), 'utf8'),
    'run-many --targets=test,e2e,typecheck --projects=desktop on 46.0.0\n',
  );
  assert.equal(
    await git(root, 'log', '-1', '--format=%s'),
    'chore(deps, desktop): electron moves to 46.0.0',
  );
  assert.deepEqual(
    (await git(root, 'show', '--name-only', '--format=', 'HEAD')).split('\n'),
    ['apps/desktop/package.json', 'package-lock.json'],
  );
  assert.equal(await git(root, 'status', '--porcelain'), '');
  assert.partialDeepStrictEqual(
    JSON.parse(await git(root, 'show', 'HEAD:apps/desktop/package.json')),
    { dependencies: { electron: '46.0.0' } },
  );
  assert.deepEqual(await push(root, sendingMain(moved), step), [
    { kind: 'pass', message: 'electron is at 46.0.0' },
  ]);
});

test('an electron that breaks the app is undone and named, and the push goes on', async () => {
  // Arrange
  await using folder = await new TemporaryFiles().directory('electron-');
  await using npm = await registry(folder.path);
  const { root, head } = await desktopApp(folder.path, npm);
  await npm.publish('electron', '46.0.0', { fields: { breaksTheApp: true } });

  // Act
  const [outcome] = await push(
    root,
    sendingMain(head),
    new NewestElectron({ root }),
  );

  // Assert
  assert.equal(outcome?.kind, 'skip');
  assert.match(
    outcome.message,
    /stays on electron 45\.0\.0, because 46\.0\.0 fails/,
  );
  assert.match(outcome.message, /desktop:e2e failed/);
  assert.equal(await git(root, 'rev-parse', 'HEAD'), head);
  assert.equal(await git(root, 'status', '--porcelain'), '');
  await assertInstalledElectron(root, '45.0.0');
});

test('a prerelease of electron moves nothing', async () => {
  // Arrange
  await using folder = await new TemporaryFiles().directory('electron-');
  await using npm = await registry(folder.path);
  const { root, head } = await desktopApp(folder.path, npm);
  await npm.publish('electron', '46.0.0-beta.1');

  // Act
  const outcomes = await push(
    root,
    sendingMain(head),
    new NewestElectron({ root }),
  );

  // Assert
  assert.deepEqual(outcomes, [
    { kind: 'pass', message: 'electron is at 45.0.0' },
  ]);
  assert.equal(await git(root, 'rev-parse', 'HEAD'), head);
});

test('a newer electron waits, and touches no file, while a peer edits the manifest it would move', async () => {
  // Arrange
  await using folder = await new TemporaryFiles().directory('electron-');
  await using npm = await registry(folder.path);
  const { root, head } = await desktopApp(folder.path, npm);
  await npm.publish('electron', '46.0.0');
  const manifest = join(root, 'apps', 'desktop', 'package.json');
  const edited = (await readFile(manifest, 'utf8')).replace(
    '"version": "0.0.0"',
    '"version": "0.0.0",\n  "description": "a peer is editing this"',
  );
  await writeFile(manifest, edited);

  // Act
  const [outcome] = await push(
    root,
    sendingMain(head),
    new NewestElectron({ root }),
  );

  // Assert
  assert.equal(outcome?.kind, 'skip');
  assert.match(outcome.message, /electron 46\.0\.0 is out/);
  assert.match(outcome.message, / M apps\/desktop\/package\.json/);
  assert.equal(await readFile(manifest, 'utf8'), edited);
  await assertInstalledElectron(root, '45.0.0');
});

test('the push goes on when npm does not answer', async () => {
  // Arrange: a registry address that nothing listens on, and an empty cache,
  // from which npm would answer.
  await using folder = await new TemporaryFiles().directory('electron-');
  await using npm = await registry(folder.path);
  const { root, head } = await desktopApp(folder.path, npm);
  await write(
    join(root, '.npmrc'),
    `registry=http://127.0.0.1:9/\ncache=${join(folder.path, 'empty-cache')}\nupdate-notifier=false\nfetch-retries=0\n`,
  );

  // Act
  const [outcome] = await push(
    root,
    sendingMain(head),
    new NewestElectron({ root }),
  );

  // Assert
  assert.equal(outcome?.kind, 'skip');
  assert.match(outcome.message, /npm did not name the latest electron/);
  assert.equal(await git(root, 'rev-parse', 'HEAD'), head);
});
