import { watch } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { IdleHandle } from '@zukhruf/async';

import type { ConnectorStatus } from '../src/desktop-api.ts';
import { stateNamed } from './states.ts';

// A stand-in for the context-compiler CLI, which the unpackaged app runs when
// CONTEXT_COMPILER_CLI names it. It plays one state of states.ts: --state
// names it, or --state-file names a file that holds the name. The app starts
// the CLI one time, so the stand-in ends when that file is written again, and
// the app's next one plays the new state. The real CLI cannot be asked for
// these states: it shows what the user's own warehouse and jobs are in.
const { values, positionals } = parseArgs({
  options: {
    state: { type: 'string' },
    'state-file': { type: 'string' },
    watch: { type: 'boolean' },
    json: { type: 'boolean' },
  },
  allowPositionals: true,
});
if (
  positionals.join(' ') !== 'status' ||
  values.watch !== true ||
  values.json !== true
)
  throw new Error(
    `The stand-in CLI plays status --watch --json, not ${JSON.stringify(process.argv.slice(2))}.`,
  );
const file = values['state-file'];
// Before the read, so it misses no write.
if (file !== undefined) watch(file, () => process.exit()).unref();
const state = stateNamed(
  file === undefined ? (values.state ?? '') : await readFile(file, 'utf8'),
);

switch (state.kind) {
  case 'follows':
    print(snapshot(state.connectors), ...state.changes);
    stayOpen();
    break;
  case 'misprints':
    print(state.json);
    stayOpen();
    break;
  case 'fails':
    print(snapshot(state.connectors));
    process.stderr.write(state.stderr);
    process.exitCode = state.exitCode;
    break;
  case 'hangs':
    stayOpen();
}

function snapshot(connectors: readonly ConnectorStatus[]) {
  return { type: 'snapshot', warehouse: 'reachable', connectors };
}

// In one write, so the app reads the lines together.
function print(...lines: readonly unknown[]): void {
  process.stdout.write(
    lines.map((line) => `${JSON.stringify(line)}\n`).join(''),
  );
}

// As status --watch, which ends only when it is stopped.
function stayOpen(): void {
  new IdleHandle().ref();
}
