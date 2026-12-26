import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { isErrno } from '@zukhruf/fs';
import { chromium } from 'playwright';
import { z } from 'zod';

import { stateNamed } from '../states/states.ts';

// Shows a state in the app that desktop:hidden runs under a name, as
// desktop:state gives them: has the app's stand-in CLI end the feed, writes the
// state to the file that it plays, starts the feed again, and goes where the
// state shows.
const [app = '', name = ''] = parseArgs({ allowPositionals: true }).positionals;
const { route, search, press, shows } = stateNamed(name);
const folder = join('/tmp/context-compiler-hidden', app);
const devTools = await readFile(
  join(folder, 'profile/DevToolsActivePort'),
  'utf8',
).catch((error: unknown) => {
  if (!isErrno(error, 'ENOENT')) throw error;
  throw new Error(
    `No app named ${JSON.stringify(app)} runs. Start it with npx nx run desktop:hidden --name=<name>, and name it with --app=<name>.`,
    { cause: error },
  );
});
// The path is of this one browser, so a port that another app got since then
// is refused.
const [port, path] = z
  .tuple([z.string(), z.string()])
  .parse(devTools.split('\n'));
await using browser = await chromium.connectOverCDP(
  `ws://127.0.0.1:${port}${path}`,
);
const [page] = browser.contexts().flatMap((context) => context.pages());
if (page === undefined) throw new Error(`The app ${app} has no page.`);
const stateFile = join(folder, 'state');
// Playwright gives the page the focus, at which some rows start the feed again.
// Whether that process reads the state before or after this write, the feed ends:
// the old state ends with the write, and this one ends by itself.
await writeFile(stateFile, 'feed-ends');
await page.evaluate(async () => {
  await new Promise<void>((ended) => {
    const unsubscribe = window.desktop.onFeed((change) => {
      if (change.kind !== 'whole' || change.feed.kind !== 'ended') return;
      unsubscribe();
      ended();
    });
  });
});
await writeFile(stateFile, name);
await page.evaluate(async () => {
  const answer = await window.desktop.retryFeed();
  if (answer.kind === 'refused') throw new Error(answer.message);
});
await page.goto(new URL(route, page.url()).href);
if (search !== undefined) await page.getByRole('searchbox').fill(search);
for (const control of press)
  await page
    .getByRole('button', { name: control, exact: true })
    .or(page.getByRole('switch', { name: control, exact: true }))
    .or(page.getByRole('checkbox', { name: control, exact: true }))
    .click();
await page
  .getByRole(shows.role, { name: shows.name })
  .or(page.getByRole(shows.role).filter({ hasText: shows.name }))
  .first()
  .waitFor();
