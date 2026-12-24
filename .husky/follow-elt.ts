import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { isErrno } from '@zukhruf/fs';
import type { Tree } from '@zukhruf/git-hooks';

import { CheckoutBump, LOCKFILE } from './checkout-bump.ts';
import { isRecord, isStrings, parseJson } from './json.ts';

const COMMITTED = 'chore(deps): @zukhruf follows elt to';

// A @zukhruf package that a lockfile installs: at the root of node_modules,
// or nested under another package.
const TOP_LEVEL = /^node_modules\/(?<name>@zukhruf\/[^/]+)$/;
const ANY_LEVEL = /(?:^|\/)node_modules\/(?<name>@zukhruf\/[^/]+)$/;

// PIN and PINNED are copies of the ones in NewestRelease of
// @zukhruf/git-hooks (dist/newest-release.js), which exports neither; PIN
// names no group for the version, which nothing here reads. An exact, `^` or
// `~` pin of one version moves in its own style, and a peer range, the
// contract of a published package, stays.
const PIN = /^(?<style>[\^~]?)\d+\.\d+\.\d+(?:-[\w.]+)?$/;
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

function isLockfile(value: unknown): value is Lockfile {
  return (
    isRecord(value) &&
    isRecord(value.packages) &&
    Object.values(value.packages).every(
      (entry) =>
        isRecord(entry) &&
        (entry.version === undefined || typeof entry.version === 'string') &&
        (entry.link === undefined || typeof entry.link === 'boolean'),
    )
  );
}

type Manifest = Partial<
  Record<(typeof PINNED)[number], Record<string, string>>
>;

function isManifest(value: unknown): value is Manifest {
  return (
    isRecord(value) &&
    PINNED.every(
      (section) => value[section] === undefined || isStrings(value[section]),
    )
  );
}

function isInstalled(value: unknown): value is { readonly version: string } {
  return isRecord(value) && typeof value.version === 'string';
}

// npm 12 prints `npm view <name> time --json` of one package as an array.
function isTimes(
  value: unknown,
): value is readonly [Readonly<Record<string, string>>] {
  return Array.isArray(value) && value.length === 1 && isStrings(value[0]);
}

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
// build breaks (#7030). When the pushed commit installs an older @zukhruf than
// elt, the step moves each pin to elt's version, installs and commits.
export class FollowElt extends CheckoutBump {
  readonly name = 'elt';

  protected async bump(tree: Tree, branch: string) {
    const lockfile = await tree.read(LOCKFILE);
    if (lockfile === undefined)
      return this.skip(`skipped: ${branch} has no ${LOCKFILE}`);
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
    const folder = join(this.root, '..', 'elt', 'node_modules', '@zukhruf');
    let installed: Set<string>;
    try {
      installed = new Set(await readdir(folder));
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return undefined;
      throw error;
    }
    const found = new Map<string, string>();
    for (const name of names) {
      const bare = name.slice('@zukhruf/'.length);
      if (!installed.has(bare)) continue;
      const { version } = parseJson(
        await readFile(join(folder, bare, 'package.json'), 'utf8'),
        isInstalled,
      );
      found.set(name, version);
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
    const uncommitted = await this.uncommitted(paths);
    if (uncommitted.length > 0)
      return this.fail(
        [
          `@zukhruf is behind ${target}, the version ../elt installs, but these files have changes that are not committed, so nothing moved:`,
          ...uncommitted.map((line) => `  ${line}`),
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
      await writeFile(join(this.root, path), movedText);
    const install = await this.command('npm', [
      'install',
      '--no-audit',
      '--no-fund',
      ...(later.kind === 'newer'
        ? [`--before=${new Date(later.first - 1).toISOString()}`]
        : []),
    ]);
    if (install.exitCode !== 0) {
      // npm writes no lockfile when it fails, so the manifests go back to
      // the commit and the checkout is as it was.
      for (const { path, text } of moved)
        await writeFile(join(this.root, path), text);
      await writeFile(join(this.root, LOCKFILE), lockfile);
      // A release reaches npm package by package, and @zukhruf/powerd, which
      // elt does not install, is among the last. NewestRelease of
      // @zukhruf/git-hooks reads npm's error the same way.
      if (/^npm error code ETARGET$/m.test(install.stderr))
        return this.skip(
          `skipped: @zukhruf ${target} is still reaching npm; the next push takes it`,
        );
      return this.fail(
        `npm install failed while @zukhruf moved to ${target}, so nothing moved:\n${install.stderr.trim()}`,
      );
    }
    const changed = [...moved.map(({ path }) => path), LOCKFILE];
    const before = topLevel(lockfile);
    const stale = Object.entries(
      parseJson(await readFile(join(this.root, LOCKFILE), 'utf8'), isLockfile)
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
    return this.commit(
      { name: '@zukhruf', version: target },
      `${COMMITTED} ${target}`,
      changed,
    );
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
        view: await this.command('npm', ['view', name, 'time', '--json']),
      })),
    );
    const published: number[] = [];
    for (const { name, view } of views) {
      if (view.exitCode !== 0)
        return {
          kind: 'failed',
          reason: `npm view ${name} time failed: ${view.stderr.trim()}`,
        };
      const [time] = parseJson(view.stdout, isTimes);
      for (const [version, at] of Object.entries(time))
        if (RELEASE.test(version) && versions.compare(version, target) > 0)
          published.push(Date.parse(at));
    }
    return published.length === 0
      ? { kind: 'none' }
      : { kind: 'newer', first: Math.min(...published) };
  }
}

// The version of each @zukhruf package that a lockfile installs from the
// registry at the root of node_modules. A link is no install.
function topLevel(text: string) {
  const installed = new Map<string, string>();
  for (const [path, { version, link }] of Object.entries(
    parseJson(text, isLockfile).packages,
  )) {
    const name = TOP_LEVEL.exec(path)?.groups?.['name'];
    if (name !== undefined && version !== undefined && link !== true)
      installed.set(name, version);
  }
  return installed;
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
  const manifest = parseJson(text, isManifest);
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
  const manifest = parseJson(text, isManifest);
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
