import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isSea } from 'node:sea';
import { fileURLToPath } from 'node:url';

import { Command, ExitError } from '@zukhruf/process';

// What --version prints: the version on the first line, then a line for each
// repository with the commit and whether its tree had uncommitted changes.
// The app has it in a file that its signature seals. A checkout has no
// version of its own, so it says 0.0.0, and asks git for the commits;
// app/build.ts makes the app's file from that answer.
export async function version(): Promise<string> {
  if (isSea())
    return readFile(
      join(dirname(process.execPath), '../Resources/version.txt'),
      'utf8',
    );
  const repository = fileURLToPath(new URL('../../..', import.meta.url));
  const commits = await Promise.all([
    commit('context-compiler', repository),
    commit('elt', join(repository, '../elt')),
  ]);
  return `${['0.0.0', ...commits].join('\n')}\n`;
}

async function commit(name: string, repository: string): Promise<string> {
  const [head, changes] = await Promise.all([
    git(repository, 'rev-parse', 'HEAD'),
    git(repository, 'status', '--porcelain'),
  ]);
  return `${name} ${head}${changes === '' ? '' : ' (uncommitted changes)'}`;
}

async function git(
  repository: string,
  ...args: readonly string[]
): Promise<string> {
  // status would take the index lock to refresh it, and fail a commit that
  // runs at the same time.
  const completed = await new Command(
    'git',
    ['--no-optional-locks', '-C', repository, ...args],
    { env: process.env, clock: globalThis },
  ).run();
  if (completed.exitCode !== 0) throw new ExitError('git', completed);
  return completed.stdout.trim();
}
