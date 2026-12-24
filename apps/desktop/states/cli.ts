import { readFile } from 'node:fs/promises';
import { setInterval } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { stateNamed } from './states.ts';

// A stand-in for the context-compiler CLI, which the unpackaged app runs when
// CONTEXT_COMPILER_CLI names it. It plays one state of states.ts: --state
// names it, or --state-file names a file that holds the name, so the state can
// change while the app runs. The real CLI cannot be asked for these states: it
// shows what the user's own warehouse and jobs are in.
const { values, positionals } = parseArgs({
  options: {
    state: { type: 'string' },
    'state-file': { type: 'string' },
    json: { type: 'boolean' },
  },
  allowPositionals: true,
});
if (positionals.join(' ') !== 'status' || values.json !== true)
  throw new Error(
    `The stand-in CLI plays status --json, not ${JSON.stringify(process.argv.slice(2))}.`,
  );
const file = values['state-file'];
const state = stateNamed(
  file === undefined ? (values.state ?? '') : await readFile(file, 'utf8'),
);

switch (state.kind) {
  case 'prints':
    process.stdout.write(
      JSON.stringify({
        type: 'snapshot',
        warehouse: 'reachable',
        connectors: state.connectors,
      }),
    );
    break;
  case 'misprints':
    process.stdout.write(JSON.stringify(state.json));
    break;
  case 'fails':
    process.stderr.write(state.stderr);
    process.exitCode = state.exitCode;
    break;
  case 'hangs':
    for await (const _ of setInterval(60_000));
}
