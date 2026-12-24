import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { Tree } from '@zukhruf/git-hooks';

import { CheckoutBump, LOCKFILE } from './checkout-bump.ts';
import { isRecord, parseJson } from './json.ts';

const WORKSPACE = 'apps/desktop';
const MANIFEST = `${WORKSPACE}/package.json`;

function isManifest(
  value: unknown,
): value is { readonly dependencies: { readonly electron: string } } {
  return (
    isRecord(value) &&
    isRecord(value.dependencies) &&
    typeof value.dependencies.electron === 'string'
  );
}

// Keeps the desktop app on Electron's latest stable release, npm's `latest`
// dist-tag: each release brings the security fixes of its Chromium. npm moves
// the pin and the lockfile. The move is committed only when the app still
// passes its tests on it; a release that breaks the app is undone and named,
// and the push goes on, so it holds up no other work.
export class NewestElectron extends CheckoutBump {
  readonly name = 'electron';

  protected async bump(tree: Tree) {
    const manifest = await tree.read(MANIFEST);
    const lockfile = await tree.read(LOCKFILE);
    if (manifest === undefined || lockfile === undefined)
      return this.skip(`skipped: no ${MANIFEST} with a ${LOCKFILE}`);
    const { electron } = parseJson(manifest, isManifest).dependencies;
    const view = await this.command('npm', [
      'view',
      'electron',
      'dist-tags.latest',
    ]);
    if (view.exitCode !== 0)
      return this.skip(
        `skipped: npm did not name the latest electron: ${view.stderr.trim()}`,
      );
    const latest = view.stdout.trim();
    if (electron === latest) return this.pass(`electron is at ${latest}`);
    const paths = [MANIFEST, LOCKFILE];
    const uncommitted = await this.uncommitted(paths);
    if (uncommitted.length > 0)
      return this.skip(
        [
          `skipped: electron ${latest} is out, but these files have changes that are not committed; the next push takes it:`,
          ...uncommitted.map((line) => `  ${line}`),
        ].join('\n'),
      );
    const failure =
      (await this.#failure('npm', [
        'install',
        `electron@${latest}`,
        '--save-exact',
        `--workspace=${WORKSPACE}`,
        '--no-audit',
        '--no-fund',
      ])) ??
      (await this.#failure('npx', [
        'nx',
        'run-many',
        '--targets=test,e2e,typecheck',
        '--projects=desktop',
      ]));
    if (failure === undefined)
      return this.commit(
        { name: 'electron', version: latest },
        `chore(deps, desktop): electron moves to ${latest}`,
        paths,
      );
    await writeFile(join(this.root, MANIFEST), manifest);
    await writeFile(join(this.root, LOCKFILE), lockfile);
    const restored = await this.#failure('npm', [
      'install',
      '--no-audit',
      '--no-fund',
    ]);
    if (restored !== undefined)
      return this.fail(
        `electron ${latest} failed, and so did the way back to ${electron}: ${restored}`,
      );
    return this.skip(
      `skipped: the desktop app stays on electron ${electron}, because ${latest} fails: ${failure}`,
    );
  }

  // Why a command failed, or undefined when it did not.
  async #failure(file: string, args: readonly string[]) {
    const { exitCode, stdout, stderr } = await this.command(file, args);
    return exitCode === 0
      ? undefined
      : `${file} ${args.join(' ')}\n${stdout}${stderr}`.trim();
  }
}
