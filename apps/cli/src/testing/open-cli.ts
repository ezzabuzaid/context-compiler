import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { TemporaryFiles } from '@zukhruf/fs';
import { Command, ExitError } from '@zukhruf/process';
import { Postgres } from '@zukhruf/testing/postgres';
import { z } from 'zod';

// main.ts names the user's own warehouse itself, so these tests run the
// commands of cli.ts over a warehouse of their own.
const startCli = fileURLToPath(new URL('start-cli.ts', import.meta.url));
const answer = fileURLToPath(new URL('answer.exp', import.meta.url));

const commandLine = z.tuple([z.string()], z.string());
const countedRows = z.object({ rows: z.int() });

// A home where Chrome keeps one profile with one bookmark, and the CLI over it
// and an empty warehouse.
export async function openCli(signal: AbortSignal) {
  const stack = new AsyncDisposableStack();
  try {
    const home = stack.use(await new TemporaryFiles().directory('cli-delete-'));
    const { connectionString: url } = stack.use(
      await new Postgres({ environment: process.env }).database({ signal }),
    );
    const chrome = join(home.path, 'Library/Application Support/Google/Chrome');
    await mkdir(join(chrome, 'Default'), { recursive: true });
    await writeFile(
      join(chrome, 'Local State'),
      JSON.stringify({
        profile: { info_cache: { Default: { name: 'Work' } } },
      }),
    );
    await writeFile(
      join(chrome, 'Default', 'Bookmarks'),
      JSON.stringify({
        roots: {
          bookmark_bar: {
            id: '1',
            guid: '0bc5d13f-2cba-5d74-951f-3f233fe6c908',
            type: 'folder',
            name: 'Bookmarks bar',
            date_added: '13350000000000000',
            children: [
              {
                id: '2',
                guid: '1bc5d13f-2cba-4d74-951f-3f233fe6c908',
                type: 'url',
                name: 'Example',
                url: 'https://example.com/',
                date_added: '13350000000000000',
              },
            ],
          },
        },
      }),
    );
    const directory = join(home.path, 'Imports');
    const env = { ...process.env, HOME: home.path };
    const started = await new Command(
      process.execPath,
      [startCli, url, directory],
      { name: 'start-cli', env, clock: globalThis },
    ).run({ signal });
    if (started.exitCode !== 0) throw new ExitError('start-cli', started);
    const [file, ...leading] = commandLine.parse(JSON.parse(started.stdout));
    const run = (...args: string[]) =>
      new Command(file, [...leading, ...args], {
        name: args.join(' '),
        env,
        clock: globalThis,
      }).run({ signal });
    return {
      home: home.path,
      directory,
      // As a script runs it, with no terminal.
      run,
      // As a person runs it in a terminal, who presses key at a question.
      terminal: (key: string, ...args: string[]) =>
        new Command(
          '/usr/bin/expect',
          [answer, key, file, ...leading, ...args],
          { name: args.join(' '), env, clock: globalThis },
        ).run({ signal }),
      // Loads Chrome and turns it off. The pass is partial, since this Chrome
      // has no history, and the bookmarks load.
      async loadThenOff() {
        const saved = await run(
          ...['setup', '--connector', 'chrome', '--collection', 'Default'],
          '--json',
        );
        if (saved.exitCode !== 0) throw new ExitError('setup', saved);
        await run('sync', '--json');
        const off = await run('disable', 'chrome', '--json');
        if (off.exitCode !== 0) throw new ExitError('disable', off);
      },
      async rows(): Promise<number> {
        const counted = await run(
          ...['delete', 'chrome', '--data', '--dry-run', '--json'],
        );
        if (counted.exitCode !== 0) throw new ExitError('delete', counted);
        return countedRows.parse(JSON.parse(counted.stdout)).rows;
      },
      [Symbol.asyncDispose]: () => stack.disposeAsync(),
    };
  } catch (error) {
    await stack.disposeAsync();
    throw error;
  }
}
