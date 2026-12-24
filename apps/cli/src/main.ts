import { addAbortListener } from 'node:events';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isSea } from 'node:sea';

import { PowerHelper } from '@zukhruf/powerd';
import { Shutdown } from '@zukhruf/shutdown';
import { CommanderError, Command as Program } from 'commander';

import { builtInConnectors } from '@workspace/connector-manifest/built-in-connectors';
import { Connectors } from '@workspace/connector-manifest/connectors';
import { provideHostModules } from '@workspace/connector-manifest/host-modules';
import {
  BackgroundWatch,
  Imports,
  Parsing,
  stopBegan,
  stopStep,
} from '@workspace/imports';
import { Settings, openSettingsDatabase } from '@workspace/settings';

import { AppInstallation } from './app-installation.ts';
import { CheckoutInstallation } from './checkout-installation.ts';
import { ApproveCommand } from './commands/approve.ts';
import { DisableCommand } from './commands/disable.ts';
import { EnableCommand } from './commands/enable.ts';
import { OptionsCommand } from './commands/options.ts';
import { SetupCommand } from './commands/setup.ts';
import { StatusCommand } from './commands/status.ts';
import { SyncCommand } from './commands/sync.ts';
import { HostWarehouse } from './host-warehouse.ts';
import { TerminalHost } from './terminal-host.ts';

if (process.platform !== 'darwin')
  throw new Error('The connectors read apps on a Mac.');

// The first SIGINT, SIGTERM or SIGHUP, or a crash, aborts its signal: the
// command stops and its cleanup runs, then the process dies by that signal,
// or exits 1 after a crash. A second signal ends it at once.
using shutdown = new Shutdown();

// The stop's first and last steps: its cause, the end of the cleanup with the
// handles that still keep the process alive, and the exit, which shows only
// once none is left. Shutdown dies by the signal in its own exit listener, so
// this one goes before it.
using stop = new DisposableStack();
stop.use(
  addAbortListener(shutdown.signal, () => {
    stopBegan(shutdown.signal.reason, globalThis);
    process.prependOnceListener('exit', () =>
      stopStep('the process exits', globalThis),
    );
  }),
);
stop.defer(() =>
  stopStep(
    `the cleanup finished; still open: ${process.getActiveResourcesInfo().join(', ') || 'nothing'}`,
    globalThis,
  ),
);

// The CLI's single executable in the app ignores NODE_OPTIONS, so
// --trace-warnings cannot reach the background watch. This is the in-process
// equivalent: it adds the stack to each warning, such as a
// TimeoutNegativeWarning (#9188).
process.traceProcessWarnings = true;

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
    "id of a speech model installed on this Mac, such as 'Hugging Face:handy-computer/cohere-transcribe-arabic-07-2026-gguf:Q8_0', or off",
  )
  .showHelpAfterError('(add --help for additional information)')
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
  using database = openSettingsDatabase(directory);
  Settings.declaration.apply(database, { rows: 'keep' });
}
// The one database every import loads into, on devbox, which trusts this
// Mac's tailnet address for the role.
const warehouse = new HostWarehouse(
  'postgres://context_compiler@devbox.tailf1764a.ts.net:5432/context_compiler',
);
await using parsing = new Parsing(
  directory,
  installation,
  globalThis,
  process.env,
);
if (transcriptionModel !== undefined)
  await parsing
    .configure(transcriptionModel === 'off' ? null : transcriptionModel)
    .catch((error: unknown) =>
      program.error(Error.isError(error) ? error.message : String(error)),
    );

const background = new BackgroundWatch(
  directory,
  installation,
  globalThis,
  process.env,
);
const host = new TerminalHost(
  () => parsing.parser,
  warehouse.url,
  installation.helper('eventkit-helper'),
  background,
);
async function loadConnectors() {
  const { connectors, broken } = await new Connectors(
    builtInConnectors,
    await installation.userFolders(),
  ).load(host);
  for (const { title, error } of broken)
    process.stderr.write(`${title} could not be loaded: ${error}\n`);
  return connectors;
}

const imports = new Imports(
  await loadConnectors(),
  loadConnectors,
  directory,
  warehouse,
  parsing,
  background,
  new PowerHelper(installation.helper('power-events')),
  globalThis,
);

// Commander throws where it would call process.exit, here and in each command
// attached below, which copies the setting: a failed command and a usage
// error reject the parse, so the disposals above run before the process
// exits with commander's exit code (#9521).
program.exitOverride();
for (const command of [
  new SetupCommand(imports, shutdown.signal),
  new EnableCommand(imports, shutdown.signal),
  new DisableCommand(imports, shutdown.signal),
  new OptionsCommand(imports, shutdown.signal),
  new SyncCommand(imports, shutdown.signal),
  new StatusCommand(imports, shutdown.signal),
  // Only the app gates the user's connectors on an approval.
  ...(installation instanceof AppInstallation
    ? [new ApproveCommand(imports, shutdown.signal, installation.approvals)]
    : []),
])
  command.attach(program);
await program
  .parseAsync([...operands, ...unknown], { from: 'user' })
  .catch((error: unknown) => {
    if (!(error instanceof CommanderError)) throw error;
    process.exitCode = error.exitCode;
  });
