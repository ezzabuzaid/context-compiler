import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { chromium } from 'playwright';
import { z } from 'zod';

import { stateNamed } from '../states/states.ts';

// Shows the state --name in the app that desktop:start:hidden runs: writes the
// name to the file that the app's stand-in CLI reads, reloads the page and
// waits until it shows the state. The target desktop:state gives the file and
// the app's debugging endpoint.
const { values, positionals } = parseArgs({
  options: { name: { type: 'string' } },
  allowPositionals: true,
});
const [stateFile, endpoint] = z.tuple([z.string(), z.url()]).parse(positionals);
const name = values.name ?? '';
const { kind } = stateNamed(name);
await using browser = await chromium.connectOverCDP(endpoint);
const [page] = browser.contexts().flatMap((context) => context.pages());
if (page === undefined) throw new Error(`The app at ${endpoint} has no page.`);
await writeFile(stateFile, name);
await page.reload();
const settled =
  kind === 'hangs'
    ? page.getByRole('status')
    : page.getByRole('list').or(page.getByRole('alert'));
await settled.waitFor();
