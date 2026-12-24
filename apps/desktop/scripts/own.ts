import { glob } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { Command, type Completed, ExitError } from '@zukhruf/process';
import { z } from 'zod';

// The checks of desktop:typecheck on some files only, for a session that works
// while others change the rest of the app: it fails only for a finding in one
// of its own files, and writes none. The argument holds the files as globs
// from the root of the repository, with spaces between them.
const root = resolve(import.meta.dirname, '../../..');
const patterns = parseArgs({ allowPositionals: true })
  .positionals.flatMap((globs) => globs.split(' '))
  .filter(Boolean);
if (patterns.length === 0)
  throw new Error(
    "Name your files: npx nx run desktop:own --files='apps/desktop/states/sync.ts apps/desktop/src/renderer/routes/sync/**'",
  );
const own = new Set((await Promise.all(patterns.map(filesThatMatch))).flat());

const checks = {
  prettier: judged('prettier', ['--check', '--ignore-unknown']),
  eslint: judged('eslint', ['--max-warnings', '0', '--no-warn-ignored']),
  tsc: typeErrors(),
  knip: unused(),
};
for (const [tool, check] of Object.entries(checks)) {
  const findings = await check;
  process.stdout.write(
    findings === '' ? `${tool}: nothing\n` : `${tool}:\n${findings}\n`,
  );
  if (findings !== '') process.exitCode = 1;
}

async function filesThatMatch(pattern: string): Promise<string[]> {
  const entries = await Array.fromAsync(
    glob(pattern, { cwd: root, withFileTypes: true }),
  );
  const files = entries
    .filter((entry) => entry.isFile())
    .map(({ parentPath, name }) => relative(root, join(parentPath, name)));
  if (files.length === 0) throw new Error(`No file matches ${pattern}.`);
  return files;
}

async function run(tool: string, args: readonly string[]): Promise<Completed> {
  return new Command(join(root, 'node_modules/.bin', tool), args, {
    name: tool,
    env: process.env,
    clock: globalThis,
    cwd: root,
  }).run();
}

// For a tool that takes the files, so all that it says is about them.
async function judged(tool: string, args: readonly string[]): Promise<string> {
  const { exitCode, output } = await run(tool, [...args, ...own]);
  return exitCode === 0 ? '' : output.trim();
}

// tsc takes a whole project.
async function typeErrors(): Promise<string> {
  const found = await Promise.all(
    [
      'tsconfig.main.json',
      'tsconfig.renderer.json',
      'scripts/tsconfig.own.json',
    ]
      .map((path) => join('apps/desktop', path))
      .map(typeErrorsIn),
  );
  return [...new Set(found.flat())].join('\n');
}

async function typeErrorsIn(config: string): Promise<string[]> {
  const project = ['--project', config];
  const [shown, checked] = await Promise.all([
    run('tsc', [...project, '--showConfig']),
    run('tsc', [
      ...project,
      ...['--noEmit', '--incremental', 'false', '--composite', 'false'],
      ...['--pretty', 'false'],
    ]),
  ]);
  if (shown.exitCode !== 0) throw new ExitError('tsc', shown);
  // The project's own files. It also reports on those that they import, by
  // options that are not theirs.
  const held = new Set(
    z
      .object({ files: z.array(z.string()) })
      .parse(JSON.parse(shown.stdout))
      .files.map((file) => relative(root, resolve(root, config, '..', file))),
  );
  // An error is a line that names its file, and the indented lines below it.
  const errors = checked.stdout
    .split(/\n(?=\S)/)
    .map((error) => error.trimEnd())
    .filter(Boolean);
  // Such as a crash: nothing was checked.
  if (checked.exitCode !== 0 && errors.length === 0)
    throw new ExitError('tsc', checked);
  return errors.filter((error) => {
    const file = /^(.+?)\(\d+,\d+\): error /.exec(error)?.[1];
    // Such as a config that tsc cannot read: nothing was checked.
    if (file === undefined) throw new Error(`${config}: ${error}`);
    return own.has(file) && held.has(file);
  });
}

// knip takes a whole workspace. Each issue is a file with one list for each
// kind of finding. A finding of several names, such as two exports of one
// value, is a list of its own.
async function unused(): Promise<string> {
  const knip = await run('knip', [
    ...['--workspace', 'apps/desktop', '--no-progress', '--no-exit-code'],
    ...['--reporter', 'json'],
  ]);
  if (knip.exitCode !== 0) throw new ExitError('knip', knip);
  const finding = z.looseObject({ name: z.string() });
  const { issues } = z
    .object({
      issues: z.array(
        z
          .object({ file: z.string() })
          .catchall(z.array(z.union([finding, z.array(finding)]))),
      ),
    })
    .parse(JSON.parse(knip.stdout));
  return issues
    .filter(({ file }) => own.has(file))
    .flatMap(({ file, ...kinds }) =>
      Object.entries(kinds).flatMap(([kind, found]) =>
        found
          .flat()
          .map(({ name }) =>
            kind === 'files'
              ? `${file}: nothing imports this file`
              : `${file}: ${kind} ${name}`,
          ),
      ),
    )
    .join('\n');
}
