import {
  type Command as Declaration,
  InvalidArgumentError,
  Option,
} from 'commander';

import { WatchReport } from '../watch-report.ts';
import { Command, type Output } from './command.ts';
import { SyncWatchRestartCommand } from './sync-watch-restart.ts';
import { SyncWatchStartCommand } from './sync-watch-start.ts';
import { SyncWatchStopCommand } from './sync-watch-stop.ts';

export class SyncWatchCommand extends Command {
  readonly name = 'watch';
  readonly summary =
    'Keep every enabled connector current as it changes, until stopped';

  protected configure(declaration: Declaration): void {
    // A copy of sync's --connector: change both. A third command that names
    // connectors to run moves it into one place. The help names the loaded
    // connectors.
    declaration.addOption(
      new Option('--connector <connector...>', 'watch only these connectors')
        .choices(this.imports.names)
        .argParser((name, before: readonly string[] | undefined) => [
          ...(before ?? []),
          this.#known(name),
        ]),
    );
    new SyncWatchStartCommand(this.imports, this.signal).attach(declaration);
    new SyncWatchRestartCommand(this.imports, this.signal).attach(declaration);
    new SyncWatchStopCommand(this.imports, this.signal).attach(declaration);
  }

  protected async run(
    declaration: Declaration,
    interactive: boolean,
  ): Promise<Output | undefined> {
    const { connector } = declaration.opts<{ connector?: string[] }>();
    await this.imports.watch(
      connector,
      new WatchReport(interactive),
      this.signal,
    );
    return undefined;
  }

  #known(name: string): string {
    const { known } = this.imports;
    if (known.includes(name)) return name;
    throw new InvalidArgumentError(`Allowed choices are ${known.join(', ')}.`);
  }
}
