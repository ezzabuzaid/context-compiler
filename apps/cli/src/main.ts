import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isSea } from 'node:sea';

import { Command as Program } from 'commander';
import postgres from 'postgres';

import {
  grantReading,
  postgresSession,
  warehouse as warehouseDeclaration,
} from '@eltjs/elt-postgresql';
import { builtInConnectors } from '@workspace/connector-manifest/built-in-connectors';
import { Connectors } from '@workspace/connector-manifest/connectors';
import { provideHostModules } from '@workspace/connector-manifest/host-modules';
import { Settings } from '@workspace/settings';

import { AppInstallation } from './app-installation.ts';
import { BackgroundWatch } from './background-watch.ts';
import { CheckoutInstallation } from './checkout-installation.ts';
import { ApproveCommand } from './commands/approve.ts';
import { OptionsCommand } from './commands/options.ts';
import { SetupCommand } from './commands/setup.ts';
import { StatusCommand } from './commands/status.ts';
import { SyncCommand } from './commands/sync.ts';
import { Imports } from './imports.ts';
import { Parsing } from './parsing.ts';
import { TerminalHost } from './terminal-host.ts';

if (process.platform !== 'darwin')
  throw new Error('The connectors read apps on a Mac.');

// Node gives each address of a host 250 ms to connect, then drops it for the
// next. A connection that takes longer, as one to Google took 200 to 400 ms
// on a Mac whose network has no IPv6 route, then fails on every address.
// RFC 8305 allows such an attempt 2 seconds at most.
setDefaultAutoSelectFamilyAttemptTimeout(2_000);

// Context Compiler.app embeds this CLI in a Node single executable; a
// checkout runs it with node.
const installation = isSea()
  ? new AppInstallation()
  : new CheckoutInstallation(import.meta.filename);

// The user's own connectors import elt and Connector from this CLI's copies.
provideHostModules((module) => installation.hostModule(module));

const program = new Program('context-compiler')
  .description('Import the apps on this Mac and keep them current.')
  .option(
    '--directory <path>',
    'directory for settings and imports',
    join(homedir(), 'Library/Application Support/Context Compiler/Imports'),
  )
  .option(
    '--transcription-model <id>',
    'file name of a speech model installed on this Mac, such as cohere-transcribe-arabic-07-2026-Q8_0.gguf, or off',
  )
  .showHelpAfterError()
  // Each command reads its own options, so sync watch --connector reaches
  // watch rather than sync.
  .enablePositionalOptions()
  .passThroughOptions();

// Read the storage option before constructing the commands' shared imports.
// Commander leaves the command and its arguments for the full parse below.
const { operands, unknown } = program.parseOptions(process.argv.slice(2));
const { directory, transcriptionModel } = program.opts<{
  directory: string;
  transcriptionModel?: string;
}>();
// The settings only check their tables; the CLI makes them at start
// (#6879). The selection is the user's, so a changed declaration keeps the
// rows.
{
  using database = Settings.open(directory);
  Settings.declaration.apply(database, { rows: 'keep' });
}
// The one database every import loads into, on devbox, which trusts this
// Mac's tailnet address for the role.
const warehouse =
  'postgres://context_compiler@devbox.tailf1764a.ts.net:5432/context_compiler';
// The destination only checks the warehouse's objects; the host applies them
// (elt-postgresql ADR 0014). The sync history and the checkpoints are
// progress, so a changed declaration keeps the rows. Then agent_reader, the
// role agents read marts as, may read the warehouse as of a position.
{
  await using sql = postgres(warehouse, { max: 1, onnotice: () => {} });
  await warehouseDeclaration.apply(postgresSession(sql), { rows: 'keep' });
  await grantReading(postgresSession(sql), 'agent_reader');
}
await using parsing = new Parsing(directory, installation);
if (transcriptionModel !== undefined)
  await parsing
    .configure(transcriptionModel === 'off' ? null : transcriptionModel)
    .catch((error: unknown) =>
      program.error(Error.isError(error) ? error.message : String(error)),
    );

const background = new BackgroundWatch(directory, installation);
const { connectors, broken } = await new Connectors(
  builtInConnectors,
  await installation.userFolders(),
).load(
  new TerminalHost(
    () => parsing.parser,
    warehouse,
    installation.helper('eventkit-helper'),
  ),
);

for (const { title, error } of broken)
  process.stderr.write(`${title} could not be loaded: ${error}\n`);

const imports = new Imports(
  connectors,
  directory,
  warehouse,
  parsing,
  background,
);

for (const command of [
  new SetupCommand(imports),
  new OptionsCommand(imports),
  new SyncCommand(imports),
  new StatusCommand(imports),
  // Only the app gates the user's connectors on an approval.
  ...(installation instanceof AppInstallation
    ? [new ApproveCommand(imports, installation.approvals)]
    : []),
])
  command.attach(program);
await program.parseAsync([...operands, ...unknown], { from: 'user' });
