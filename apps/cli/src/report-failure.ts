import { inspect } from 'node:util';

import { CommanderError } from 'commander';

import { inWords } from '@workspace/imports';

import { isInteractive } from './interactive.ts';
import { json } from './table.ts';

// Ends the CLI for an error of its start, of commander or of a command: sets
// the exit status and, for scripts, says why as the last line of the output:
// {"error":"…"}. commander wrote its own errors to stderr, and a command's
// through it, so only an error of the start or of the cleanup is written there
// here.
export function reportFailure(error: unknown): void {
  const why = reason(first(error));
  if (error instanceof CommanderError) process.exitCode = error.exitCode;
  else {
    process.exitCode = 1;
    process.stderr.write(
      `${inspect(error, { depth: Infinity })}\nerror: ${why}\n`,
    );
  }
  // commander ends --help as an error with status 0.
  if (process.exitCode !== 0 && !isInteractive())
    process.stdout.write(`${json({ error: why }, 0)}\n`);
}

// The error that ended the work, without those of the cleanup after it.
function first(error: unknown): unknown {
  return error instanceof SuppressedError ? first(error.suppressed) : error;
}

function reason(error: unknown): string {
  // commander shows its help for a missing command, and for help of a command
  // that it does not know, and names no error.
  if (error instanceof CommanderError && error.code === 'commander.help')
    return 'No such command, or none named; --help lists them.';
  return inWords(error).replace(/^error: /, '');
}
