import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { Command, ExitError } from '@zukhruf/process';

// Applies the warehouse, as install-app does before it replaces the app, and
// prints as JSON the argv that runs a command of cli.ts over it, before the
// arguments of the command. A program and no module, since the desktop's tests
// use it too, and the desktop imports no code of the CLI.
const {
  positionals: [warehouse, directory],
} = parseArgs({ allowPositionals: true });
if (warehouse === undefined || directory === undefined)
  throw new TypeError('Usage: start-cli.ts <warehouse url> <directory>');
const args = [
  fileURLToPath(new URL('cli.ts', import.meta.url)),
  '--warehouse',
  warehouse,
  '--directory',
  directory,
];
const applied = await new Command(
  process.execPath,
  [...args, 'warehouse', 'apply'],
  { env: process.env, clock: globalThis },
).run();
if (applied.exitCode !== 0) throw new ExitError('warehouse apply', applied);
console.log(JSON.stringify([process.execPath, ...args]));
