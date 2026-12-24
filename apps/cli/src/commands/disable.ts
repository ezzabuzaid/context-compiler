import type { Command as Declaration } from 'commander';

import { Command, type Output } from './command.ts';

export class DisableCommand extends Command {
  readonly name = 'disable';
  readonly summary =
    'Stop importing connectors; the rows, selection and checkpoints of each one stay, and enable resumes it';

  protected configure(declaration: Declaration): void {
    // A copy lives in enable's argument: change both.
    declaration.argument(
      '<connector...>',
      'connectors to turn off, by their names in status --json',
    );
  }

  protected async run(declaration: Declaration): Promise<Output> {
    const names = declaration.args;
    const selections = this.imports.disable(names);
    return {
      data: { connectors: selections },
      text: () =>
        `Turned off ${names.map((name) => this.imports.title(name)).join(', ')}.`,
    };
  }
}
