import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { chromium } from 'playwright';
import { z } from 'zod';

import { stateNamed } from '../states/states.ts';

// Shows the state --name in the app that desktop:start:hidden runs: writes the
// name to the file that the app's stand-in CLI reads, which ends that CLI,
// starts it again as "Try Again" does, and waits until the page shows the
// state. The target desktop:state gives the file and the app's debugging
// endpoint.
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
await page.getByRole('button', { name: 'Try Again' }).waitFor();
// Not a click: this resolves after the page got the push of the new start, so
// the wait below cannot meet the alert of the old one.
await page.evaluate(() => window.desktop.retryStatus());
switch (kind) {
  case 'hangs':
    await page.getByRole('status').waitFor();
    break;
  case 'follows':
    await page.getByRole('list').or(page.getByRole('alert')).waitFor();
    break;
  case 'misprints':
  case 'fails':
    await page.getByRole('alert').waitFor();
}
