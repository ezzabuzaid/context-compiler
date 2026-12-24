import { isatty } from 'node:tty';
import { parseArgs } from 'node:util';

// Whether a person is at the terminal and may be prompted; otherwise the
// output is JSON and nothing prompts. Read from the arguments and not from the
// options of a command, since a start that fails or a wrong command name has
// no command.
export function isInteractive(): boolean {
  const { values } = parseArgs({
    options: { json: { type: 'boolean' } },
    strict: false,
  });
  return (
    values.json !== true &&
    isatty(process.stdin.fd) &&
    isatty(process.stdout.fd)
  );
}
