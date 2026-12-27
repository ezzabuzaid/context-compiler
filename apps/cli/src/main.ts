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
import { DeleteCommand } from './commands/delete.ts';
import { DisableCommand } from './commands/disable.ts';
import { EnableCommand } from './commands/enable.ts';
import { GoogleSignInCommand } from './commands/google-sign-in.ts';
import { NotifyAfterCommand } from './commands/notify-after.ts';
import { OptionsCommand } from './commands/options.ts';
import { SetupCommand } from './commands/setup.ts';
import { SnoozeCommand } from './commands/snooze.ts';
import { SpeechModelCommand } from './commands/speech-model.ts';
import { StatusCommand } from './commands/status.ts';
import { SyncCommand } from './commands/sync.ts';
import { WarehouseApplyCommand } from './commands/warehouse-apply.ts';
import { GoogleFact } from './facts/google.ts';
import { InstagramFact } from './facts/instagram.ts';
import { PermissionsFact } from './facts/permissions.ts';
import { VoiceNotesFact } from './facts/voice-notes.ts';
import { HostWarehouse } from './host-warehouse.ts';
import { reportFailure } from './report-failure.ts';
import { TerminalHost } from './terminal-host.ts';
import { version } from './version.ts';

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

try {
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
    .option('--version', 'print the version and the commits it is built from')
    .showHelpAfterError('(add --help for additional information)')
    // Each command reads its own options, so sync watch --connector reaches
    // watch rather than sync.
    .enablePositionalOptions()
    .passThroughOptions()
    // Commander throws where it would call process.exit, here and in each command
    // attached below, which copies the setting: a failed command and a usage
    // error reject the parse, so the disposals of this block run before the
    // process exits with commander's exit code (#9521).
    .exitOverride();

  // Read the storage option before constructing the commands' shared imports.
  // Commander leaves the command and its arguments for the full parse below.
  const { operands, unknown } = program.parseOptions(process.argv.slice(2));
  const options = program.opts<{ directory: string; version?: true }>();
  if (options.version) {
    process.stdout.write(await version());
    // As commander ends --help: an error with status 0.
    throw new CommanderError(0, 'commander.version', 'the version is printed');
  }
  const { directory } = options;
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
  const background = new BackgroundWatch(
    directory,
    installation,
    globalThis,
    process.env,
  );
  // The settings only check their tables; the CLI makes them (#6879). The
  // selection is the user's, so a changed declaration keeps its rows.
  const makeStore = () => {
    using database = openSettingsDatabase(directory);
    Settings.declaration.apply(database, { rows: 'keep' });
  };
  // The background watch makes them at once and records its run before the
  // connectors load, so a load that fails leaves a record too. It records each
  // start over the one before. For anyone else a command that runs makes them:
  // help and a usage error leave the store as it is. So does warehouse apply:
  // install-app runs it from the new version while the old one is installed,
  // and the old one keeps its settings when the apply fails.
  const ofWarehouse = program
    .command('warehouse')
    .description('The database every import loads into');
  if (background.runsHere) makeStore();
  else
    program.hook('preAction', (_program, command) => {
      if (command.parent !== ofWarehouse) makeStore();
    });
  using _run = background.runsHere ? background.began() : undefined;
  const host = new TerminalHost(
    directory,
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

  using imports = new Imports(
    await loadConnectors(),
    loadConnectors,
    directory,
    warehouse,
    parsing,
    background,
    new PowerHelper(installation.helper('power-events')),
    globalThis,
  );

  for (const command of [
    new SetupCommand(imports, shutdown.signal),
    new EnableCommand(imports, shutdown.signal),
    new DisableCommand(imports, shutdown.signal),
    new OptionsCommand(imports, shutdown.signal),
    new DeleteCommand(imports, shutdown.signal),
    new SyncCommand(imports, shutdown.signal),
    new StatusCommand(imports, shutdown.signal, [
      new PermissionsFact(imports),
      new VoiceNotesFact(imports, parsing),
      new GoogleFact(imports),
      new InstagramFact(imports),
    ]),
    new SpeechModelCommand(imports, shutdown.signal, parsing),
    // Only the app gates the user's connectors on an approval.
    ...(installation instanceof AppInstallation
      ? [new ApproveCommand(imports, shutdown.signal, installation.approvals)]
      : []),
  ])
    command.attach(program);
  new GoogleSignInCommand(imports, shutdown.signal, host).attach(
    program.command('google').description("The user's Google account"),
  );
  new WarehouseApplyCommand(imports, shutdown.signal, warehouse).attach(
    ofWarehouse,
  );
  const notify = program
    .command('notify')
    .description('When you hear of a problem');
  new NotifyAfterCommand(imports, shutdown.signal).attach(notify);
  new SnoozeCommand(imports, shutdown.signal).attach(notify);
  await program.parseAsync([...operands, ...unknown], { from: 'user' });
} catch (error) {
  reportFailure(error);
}
