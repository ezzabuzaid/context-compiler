import { PowerHelper } from '@zukhruf/powerd';
import { Shutdown } from '@zukhruf/shutdown';
import { Command as Program } from 'commander';
import postgres from 'postgres';

import { builtInConnectors } from '@workspace/connector-manifest/built-in-connectors';
import { Connectors } from '@workspace/connector-manifest/connectors';
import { provideHostModules } from '@workspace/connector-manifest/host-modules';
import { BackgroundWatch, Imports, Parsing } from '@workspace/imports';
import { Settings, openSettingsDatabase } from '@workspace/settings';

import { CheckoutInstallation } from '../checkout-installation.ts';
import { DeleteCommand } from '../commands/delete.ts';
import { DisableCommand } from '../commands/disable.ts';
import { EnableCommand } from '../commands/enable.ts';
import { SetupCommand } from '../commands/setup.ts';
import { StatusCommand } from '../commands/status.ts';
import { SyncCommand } from '../commands/sync.ts';
import { WarehouseApplyCommand } from '../commands/warehouse-apply.ts';
import { GoogleFact } from '../facts/google.ts';
import { InstagramFact } from '../facts/instagram.ts';
import { PermissionsFact } from '../facts/permissions.ts';
import { VoiceNotesFact } from '../facts/voice-notes.ts';
import { HostWarehouse } from '../host-warehouse.ts';
import { reportFailure } from '../report-failure.ts';
import { TerminalHost } from '../terminal-host.ts';

// A warehouse on the Postgres server that the tests share. The user's server has
// the role that agents read as; here the first apply makes it, for every test.
class TestWarehouse extends HostWarehouse {
  override async declare(): Promise<void> {
    {
      await using sql = postgres(this.url, { max: 1, onnotice: () => {} });
      await sql.unsafe(
        'DO $$ BEGIN CREATE ROLE agent_reader; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$',
      );
    }
    await super.declare();
  }
}

// The commands that load, clear and tell the status, as main.ts builds them,
// over the warehouse that a test names: main.ts names the user's own warehouse
// itself.
using shutdown = new Shutdown();
try {
  const program = new Program('context-compiler')
    .requiredOption('--warehouse <url>')
    .requiredOption('--directory <path>')
    .enablePositionalOptions()
    .passThroughOptions()
    .exitOverride();
  const { operands, unknown } = program.parseOptions(process.argv.slice(2));
  const { directory, warehouse: url } = program.opts<{
    directory: string;
    warehouse: string;
  }>();
  const installation = new CheckoutInstallation(import.meta.filename);
  provideHostModules((module) => installation.hostModule(module));
  const warehouse = new TestWarehouse(url);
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
  {
    using database = openSettingsDatabase(directory);
    Settings.declaration.apply(database, { rows: 'keep' });
  }
  const host = new TerminalHost(
    directory,
    () => parsing.parser,
    url,
    installation.helper('eventkit-helper'),
    background,
  );
  const load = async () =>
    (
      await new Connectors(
        builtInConnectors,
        await installation.userFolders(),
      ).load(host)
    ).connectors;
  using imports = new Imports(
    await load(),
    load,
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
    new DeleteCommand(imports, shutdown.signal),
    new SyncCommand(imports, shutdown.signal),
    new StatusCommand(imports, shutdown.signal, [
      new PermissionsFact(imports),
      new VoiceNotesFact(imports, parsing),
      new GoogleFact(imports),
      new InstagramFact(imports),
    ]),
  ])
    command.attach(program);
  new WarehouseApplyCommand(imports, shutdown.signal, warehouse).attach(
    program.command('warehouse'),
  );
  await program.parseAsync([...operands, ...unknown], { from: 'user' });
} catch (error) {
  reportFailure(error);
}
