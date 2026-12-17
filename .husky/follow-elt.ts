import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { type Push, Step, type Tree } from '@zukhruf/git-hooks';

const LOCKFILE = 'package-lock.json';
const COMMITTED = 'chore(deps): @zukhruf follows elt to';

// A @zukhruf package that a lockfile installs: at the root of node_modules,
// or nested under another package.
const TOP_LEVEL = /^node_modules\/(?<name>@zukhruf\/[^/]+)$/;
const ANY_LEVEL = /(?:^|\/)node_modules\/(?<name>@zukhruf\/[^/]+)$/;

// PIN and PINNED are copies of the ones in NewestRelease of
// @zukhruf/git-hooks (dist/newest-release.js), which exports neither: an
// exact, `^` or `~` pin of one version moves in its own style, and a peer
// range, the contract of a published package, stays.
const PIN = /^(?<style>[\^~]?)(?<version>\d+\.\d+\.\d+(?:-[\w.]+)?)$/;
const PINNED = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
] as const;

// @zukhruf releases plain x.y.z versions; a numeric collation orders them
// part by part, so 0.8.390 comes after 0.8.39.
const versions = new Intl.Collator('en', { numeric: true });

// A key of npm's `time` field that names a release, not `created` or
// `modified`.
const RELEASE = /^\d+\.\d+\.\d+$/;

interface Lockfile {
  readonly packages: Readonly<
    Record<string, { readonly version?: string; readonly link?: boolean }>
  >;
}

type Manifest = Partial<
  Record<(typeof PINNED)[number], Record<string, string>>
>;

// A manifest of the pushed commit that pins a @zukhruf package: its text in
// the commit, and its text with each pin at the version elt installs.
interface Pinning {
  readonly path: string;
  readonly text: string;
  readonly movedText: string;
}

// Keeps this repo on the @zukhruf version that the sibling checkout ../elt
// installs. The @eltjs packages are workspaces linked from ../elt, and Node
// resolves their imports from ../elt/node_modules, so when the two installs
// differ, two copies of a @zukhruf class with #private fields meet and the
// build breaks (#7030). NewestRelease cannot keep this repo level: it bumps
// in a snapshot, where the ../elt links do not resolve, so it skips this
// repo (#7024). This step bumps in the checkout itself, which sees ../elt.
// A push that sends no commit counts as a push of HEAD's branch when that
// branch is level with its remote-tracking ref, so an up-to-date push
// follows elt too. When the pushed commit installs an older @zukhruf than
// elt, the step moves each pin to elt's version, runs npm install, commits
// the manifests and the lockfile as a commit of their own, and stops the
// push one time, as NewestRelease does.
export class FollowElt extends Step<Push> {
  readonly name = 'elt';
  readonly #root: string;

  constructor({ root }: { readonly root: string }) {
    super();
    this.#root = root;
  }

  async run(push: Push) {
    const branch = await push.checkedOut();
    if (branch === undefined) return this.skip('skipped: HEAD is on no branch');
    const branchName = branch.ref.replace(/^refs\/heads\//, '');
    // An up-to-date `git push` gives the hook no line, and the pushes after
    // elt moves its @zukhruf often send nothing new (#9020). The rule and its
    // messages are NewestRelease's (zukhruf ADR 0007, #8381).
    if (push.updates.length === 0) {
      if (push.remote.name === push.remote.url)
        return this.skip(
          `skipped: the push sends no commit and names a URL, not a remote, so there is no remote-tracking ref of ${branchName}`,
        );
      const upstream = `${push.remote.name}/${branchName}`;
      const distance = await push.distanceFromUpstream(branch);
      if (distance === undefined)
        return this.skip(
          `skipped: the push sends no commit, and there is no ${upstream} to compare ${branchName} with`,
        );
      const commits = (count: number) =>
        `${count} ${count === 1 ? 'commit' : 'commits'}`;
      const sides = [
        ...(distance.ahead > 0 ? [`${commits(distance.ahead)} ahead of`] : []),
        ...(distance.behind > 0 ? [`${commits(distance.behind)} behind`] : []),
      ];
      if (sides.length > 0)
        return this.skip(
          `skipped: the push sends no commit, and ${branchName} is ${sides.join(' and ')} ${upstream}`,
        );
    } else if (
      !push.updates.some(
        (update) =>
          update.kind !== 'delete' &&
          update.localRef === branch.ref &&
          update.head === branch.sha,
      )
    )
      return this.skip(
        `skipped: the push does not send ${branchName} at HEAD (${branch.sha.slice(0, 7)})`,
      );
    const tree = await push.tree(branch.sha);
    const lockfile = await tree.read(LOCKFILE);
    if (lockfile === undefined)
      return this.skip(`skipped: ${branchName} has no ${LOCKFILE}`);
    const ours = topLevel(lockfile);
    const elt = await this.#eltVersions([...ours.keys()]);
    if (elt === undefined)
      return this.skip(
        'skipped: ../elt has no node_modules/@zukhruf, so there is nothing to follow',
      );
    if (elt.size === 0)
      return this.skip(
        'skipped: ../elt installs none of the @zukhruf packages of this repo',
      );
    const byVersion = Map.groupBy(elt, ([, version]) => version);
    const [target, ...others] = [...byVersion.keys()];
    if (target === undefined || others.length > 0)
      return this.fail(
        [
          '../elt installs more than one @zukhruf version, so there is no one version to follow:',
          ...[...byVersion].map(
            ([version, names]) =>
              `  ${version}: ${names.map(([name]) => name).join(', ')}`,
          ),
          'pull elt and run npm install in ../elt to bring them level, then push again',
        ].join('\n'),
      );
    const order = (name: string) =>
      versions.compare(ours.get(name) ?? '', target);
    const ahead = [...elt.keys()].filter((name) => order(name) > 0);
    if (ahead.length > 0)
      return this.fail(
        [
          `elt is behind: ../elt installs @zukhruf ${target}, and this repo installs`,
          ...ahead.map((name) => `  ${name} ${ours.get(name) ?? ''}`),
          'pull elt and run npm install in ../elt to bring it level, then push again',
        ].join('\n'),
      );
    const behind = [...elt.keys()].filter((name) => order(name) < 0);
    if (behind.length === 0)
      return this.pass(`@zukhruf packages are at ${target}, as in ../elt`);
    return this.#follow(tree, lockfile, target, [...elt.keys()]);
  }

  // The version that ../elt installs of each of `names`, or undefined when
  // ../elt has no node_modules/@zukhruf. A name that elt does not install is
  // left out.
  async #eltVersions(names: readonly string[]) {
    const folder = join(this.#root, '..', 'elt', 'node_modules', '@zukhruf');
    let installed: Set<string>;
    try {
      installed = new Set(await readdir(folder));
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
    const found = new Map<string, string>();
    for (const name of names) {
      const bare = name.slice('@zukhruf/'.length);
      if (!installed.has(bare)) continue;
      const manifest: { version: string } = JSON.parse(
        await readFile(join(folder, bare, 'package.json'), 'utf8'),
      );
      found.set(name, manifest.version);
    }
    return found;
  }

  // Moves each @zukhruf pin of the pushed commit to `target`, installs, and
  // commits the manifests and the lockfile, when no other session is
  // changing them. A pin moves to `^target`, in which npm resolves its newest
  // release, so when the registry has a release after `target`, npm installs
  // with --before the first publish of one, and resolves `target` (#8031).
  async #follow(
    tree: Tree,
    lockfile: string,
    target: string,
    shared: readonly string[],
  ) {
    const pinning = await pinnings(tree, target);
    const paths = [...pinning.map(({ path }) => path), LOCKFILE];
    const status = await this.#git(['status', '--porcelain', '--', ...paths]);
    if (status !== '')
      return this.fail(
        [
          `@zukhruf is behind ${target}, the version ../elt installs, but these files have changes that are not committed, so nothing moved:`,
          ...status.split('\n').map((line) => `  ${line}`),
          'when their owner commits them, push again',
        ].join('\n'),
      );
    const checked = new Set([
      ...shared,
      ...pinning.flatMap(({ text }) => pinnedNames(text)),
    ]);
    const later = await this.#releasedAfter([...checked], target);
    if (later.kind === 'failed')
      return this.fail(
        `${later.reason}, so @zukhruf did not move to ${target}`,
      );
    const moved = pinning.filter(({ text, movedText }) => text !== movedText);
    for (const { path, movedText } of moved)
      await writeFile(join(this.#root, path), movedText);
    const install = await run(
      'npm',
      [
        'install',
        '--no-audit',
        '--no-fund',
        ...(later.kind === 'newer'
          ? [`--before=${new Date(later.first - 1).toISOString()}`]
          : []),
      ],
      this.#root,
    );
    if (install.status !== 0) {
      // npm writes no lockfile when it fails, so the manifests go back to
      // the commit and the checkout is as it was.
      for (const { path, text } of moved)
        await writeFile(join(this.#root, path), text);
      await writeFile(join(this.#root, LOCKFILE), lockfile);
      return this.fail(
        `npm install failed while @zukhruf moved to ${target}, so nothing moved:\n${install.stderr.trim()}`,
      );
    }
    const changed = [...moved.map(({ path }) => path), LOCKFILE];
    const before = topLevel(lockfile);
    const stale = Object.entries(
      parseLockfile(await readFile(join(this.#root, LOCKFILE), 'utf8'))
        .packages,
    ).filter(([path, { version }]) => {
      const name = ANY_LEVEL.exec(path)?.groups?.['name'];
      return (
        name !== undefined &&
        checked.has(name) &&
        version !== target &&
        (TOP_LEVEL.test(path) || version === before.get(name))
      );
    });
    if (stale.length > 0)
      return this.fail(
        [
          `npm install left a @zukhruf copy at a version other than ${target}:`,
          ...stale.map(([path, { version }]) => `  ${path} ${version ?? ''}`),
          `these files changed and are not committed: ${changed.join(', ')}`,
        ].join('\n'),
      );
    const commit = await run(
      'git',
      [
        'commit',
        '--quiet',
        '--message',
        `${COMMITTED} ${target}`,
        '--',
        ...changed,
      ],
      this.#root,
    );
    if (commit.status !== 0)
      return this.fail(
        [
          `git commit failed after @zukhruf moved to ${target}:`,
          `${commit.stdout}${commit.stderr}`.trim(),
          `these files changed and are not committed: ${changed.join(', ')}`,
        ].join('\n'),
      );
    const sha = await this.#git(['rev-parse', '--short', 'HEAD']);
    return this.fail(`moved @zukhruf to ${target} in ${sha}; push again`);
  }

  // The first publish time, in ms, of a release after `target` of any of
  // `names`, from npm's `time` field.
  async #releasedAfter(
    names: readonly string[],
    target: string,
  ): Promise<
    | { readonly kind: 'failed'; readonly reason: string }
    | { readonly kind: 'none' }
    | { readonly kind: 'newer'; readonly first: number }
  > {
    const views = await Promise.all(
      names.map(async (name) => ({
        name,
        view: await run('npm', ['view', name, 'time', '--json'], this.#root),
      })),
    );
    const published: number[] = [];
    for (const { name, view } of views) {
      if (view.status !== 0)
        return {
          kind: 'failed',
          reason: `npm view ${name} time failed: ${view.stderr.trim()}`,
        };
      // npm 12 prints `--json` of one package as an array.
      const [time]: [Readonly<Record<string, string>>] = JSON.parse(
        view.stdout,
      );
      for (const [version, at] of Object.entries(time))
        if (RELEASE.test(version) && versions.compare(version, target) > 0)
          published.push(Date.parse(at));
    }
    return published.length === 0
      ? { kind: 'none' }
      : { kind: 'newer', first: Math.min(...published) };
  }

  // Runs git in the checkout, and gives its output without the last newline.
  async #git(args: readonly string[]) {
    const result = await run('git', args, this.#root);
    if (result.status !== 0)
      throw new Error(`git ${args.join(' ')} failed: ${result.stderr.trim()}`);
    return result.stdout.trimEnd();
  }
}

// The version of each @zukhruf package that a lockfile installs from the
// registry at the root of node_modules. A link is no install.
function topLevel(text: string) {
  const installed = new Map<string, string>();
  for (const [path, { version, link }] of Object.entries(
    parseLockfile(text).packages,
  )) {
    const name = TOP_LEVEL.exec(path)?.groups?.['name'];
    if (name !== undefined && version !== undefined && link !== true)
      installed.set(name, version);
  }
  return installed;
}

function parseLockfile(text: string): Lockfile {
  return JSON.parse(text);
}

// Each package.json of the commit that pins a @zukhruf package.
async function pinnings(tree: Tree, target: string) {
  const found: Pinning[] = [];
  for (const { path, kind } of tree.entries([
    'package.json',
    '**/package.json',
  ])) {
    if (kind !== 'file') continue;
    const text = await tree.read(path);
    if (text === undefined || pinnedNames(text).length === 0) continue;
    found.push({ path, text, movedText: movedPins(text, target) });
  }
  return found;
}

function pinnedNames(text: string) {
  const manifest: Manifest = JSON.parse(text);
  return PINNED.flatMap((section) =>
    Object.keys(manifest[section] ?? {}).filter((name) =>
      name.startsWith('@zukhruf/'),
    ),
  );
}

// The manifest with each exact, `^` or `~` pin of a @zukhruf package at
// `target`, in its own style, written as npm writes a package.json: with the
// indent and the last newline of `text`.
function movedPins(text: string, target: string) {
  const manifest: Manifest = JSON.parse(text);
  for (const section of PINNED) {
    const pins = manifest[section] ?? {};
    for (const [name, pin] of Object.entries(pins)) {
      const style = PIN.exec(pin)?.groups?.['style'];
      if (name.startsWith('@zukhruf/') && style !== undefined)
        pins[name] = `${style}${target}`;
    }
  }
  const indent = /^\{\r?\n(?<indent>[ \t]+)/.exec(text)?.groups?.['indent'];
  const newline = text.endsWith('\n') ? '\n' : '';
  return `${JSON.stringify(manifest, null, indent ?? 2)}${newline}`;
}

function isMissing(error: unknown) {
  return Error.isError(error) && 'code' in error && error.code === 'ENOENT';
}

// Runs a command in `cwd`, and gives its exit code and output. An exit code
// other than 0 is a result; a command that cannot start throws.
async function run(command: string, args: readonly string[], cwd: string) {
  const child = spawn(command, args, {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stdout: string[] = [];
  const stderr: string[] = [];
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    stdout.push(chunk);
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr.push(chunk);
  });
  await once(child, 'close');
  return {
    status: child.exitCode,
    stdout: stdout.join(''),
    stderr: stderr.join(''),
  };
}
