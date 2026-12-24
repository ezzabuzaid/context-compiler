import type { Command as Declaration } from 'commander';

import { Command, type Output } from './command.ts';

export class EnableCommand extends Command {
  readonly name = 'enable';
  readonly summary =
    'Turn connectors on with the selection each one had, or with everything; the import goes on from where it stopped';

  protected configure(declaration: Declaration): void {
    // A copy lives in disable's argument: change both.
    declaration.argument(
      '<connector...>',
      'connectors to turn on, by their names in status --json',
    );
  }

  protected async run(declaration: Declaration): Promise<Output> {
    const names: string[] = declaration.processedArgs[0];
    const selections = this.imports.enable(names);
    return {
      data: { connectors: selections },
      text: () =>
        `Turned on ${names.map((name) => this.imports.title(name)).join(', ')}.`,
    };
  }
}
