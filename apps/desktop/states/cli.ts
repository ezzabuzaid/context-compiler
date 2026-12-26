import { appendFile, open, readFile, watch } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { IdleHandle } from '@zukhruf/async';

import type { Reread, StatusLine } from '../src/contract/feed.ts';
import { choices } from './connectors.ts';
import type { CommandAnswer, State } from './state.ts';
import { stateNamed } from './states.ts';

// A stand-in for the context-compiler CLI, which the unpackaged app runs when
// CONTEXT_COMPILER_CLI names it. In --folder, the file state names the state
// of states.ts that it plays, and each command adds to the file lines what the
// feed prints because of it. The real CLI cannot be asked for these states: it
// shows what the user's own warehouse and jobs are in.
const { values, tokens } = parseArgs({
  options: { folder: { type: 'string' }, json: { type: 'boolean' } },
  // The command and its options are the state's to know.
  strict: false,
  tokens: true,
});
const { folder, json } = values;
if (typeof folder !== 'string' || json !== true)
  throw new Error('The stand-in CLI takes --folder <folder> and --json.');
const command = tokens
  .flatMap((token) => {
    if (token.kind === 'positional') return [token.value];
    if (token.kind === 'option-terminator') return ['--'];
    if (token.name === 'folder' || token.name === 'json') return [];
    return token.inlineValue === true
      ? [`${token.rawName}=${token.value}`]
      : [token.rawName];
  })
  .join(' ');
const stateFile = join(folder, 'state');
const linesFile = join(folder, 'lines');

// Before the read, so it misses no write.
void endWithState();
const name = await readFile(stateFile, 'utf8');
const state = stateNamed(name);
if (command === 'status --watch') await play(state.feed);
else
  await answer(
    state.answers[command] ??
      listing(command) ?? {
        kind: 'refuses',
        message: `The state ${name} does not say how to answer ${command}.`,
      },
  );

// The page of each connector that is on asks for its choices.
function listing(asked: string): CommandAnswer | undefined {
  const [verb, connector = ''] = asked.split(' ');
  const lists = verb === 'options' ? choices(connector) : undefined;
  return lists && { kind: 'prints', lines: [lists], then: [] };
}

// Each process plays one state. When the file names another, the process ends,
// and e2e/show-state.ts has the app start the feed again.
async function endWithState(): Promise<void> {
  for await (const _change of watch(stateFile, { persistent: false }))
    process.exit();
}

async function play(feed: State['feed']): Promise<void> {
  // Empty, because the feed of a new process tells the whole state.
  await using lines = await open(linesFile, 'w+');
  switch (feed.kind) {
    case 'fails':
      print(feed.lines);
      fail(feed.message);
      return;
    case 'follows':
      print([...feed.lines, bookmark({ kind: 'everything' })]);
      break;
    case 'misprints':
      print([feed.json]);
      break;
    case 'hangs':
  }
  // The watch keeps the process, which ends only when it is stopped, as
  // status --watch does. Each read goes on from the end of the last. The feed
  // of the real CLI prints what a command changed about a second after that
  // command ended, so a page that shows it only by then has a fault here too.
  for await (const _change of watch(linesFile)) {
    await setTimeout(1_000);
    process.stdout.write(await lines.readFile());
  }
}

async function answer(given: CommandAnswer): Promise<void> {
  switch (given.kind) {
    case 'prints':
      await appendFile(
        linesFile,
        jsonLines([...given.then, ...readAgain().map(bookmark)]),
      );
      print(given.lines);
      break;
    case 'refuses':
      fail(given.message);
      break;
    case 'hangs':
      new IdleHandle().ref();
  }
}

// What the feed of the real CLI reads again after the command.
function readAgain(): readonly Reread[] {
  const [verb, ...rest] = command.split(' ');
  switch (verb) {
    case 'enable':
    case 'disable':
      return [{ kind: 'settings', connectors: rest }];
    case 'sync':
      return rest[0] === 'watch'
        ? [{ kind: 'background' }]
        : rest
            .filter((word) => word !== '--connector')
            .map((connector) => ({ kind: 'pass', connector }));
    // After --connector.
    case 'setup':
      return [{ kind: 'settings', connectors: rest.slice(1, 2) }];
    case 'delete':
      return rest.includes('--dry-run')
        ? []
        : [{ kind: 'settings', connectors: rest.slice(0, 1) }];
    case 'options':
      return [];
    case 'speech-model':
    case 'google':
      return [{ kind: 'setup' }];
    case 'notify':
      return [{ kind: 'alerts' }];
    default:
      throw new Error(`The stand-in does not know what ${command} changes.`);
  }
}

function bookmark(read: Reread): StatusLine {
  return { type: 'bookmark', read };
}

// As a failed command of the real CLI does with --json.
function fail(message: string): void {
  print([{ error: message }]);
  process.stderr.write(`error: ${message}\n`);
  process.exitCode = 1;
}

// In one write, so the app reads the lines together.
function print(lines: readonly unknown[]): void {
  process.stdout.write(jsonLines(lines));
}

function jsonLines(lines: readonly unknown[]): string {
  return lines.map((line) => `${JSON.stringify(line)}\n`).join('');
}
