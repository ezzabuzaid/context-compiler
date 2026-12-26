import { cancel, confirm, isCancel } from '@clack/prompts';
import { Argument, type Command as Declaration } from 'commander';
import { z } from 'zod';

import { counted } from '../table.ts';
import { Command, type Output } from './command.ts';

export class DeleteCommand extends Command {
  readonly name = 'delete';
  readonly summary =
    'Delete the rows and files that a connector that is off stored; its selection stays';

  protected configure(declaration: Declaration): void {
    declaration
      .addArgument(
        new Argument('<connector>', 'a connector that is off').choices(
          this.imports.names,
        ),
      )
      .requiredOption(
        '--data',
        'delete its rows, its files and the text read out of them',
      )
      .option('--dry-run', 'count the rows and delete nothing');
  }

  protected async run(
    declaration: Declaration,
    interactive: boolean,
  ): Promise<Output | undefined> {
    const name = z.string().parse(declaration.processedArgs[0]);
    const title = this.imports.title(name);
    if (declaration.opts<{ dryRun?: true }>().dryRun === true) {
      const rows = await this.imports.countRows(name, this.signal);
      return {
        data: { connector: name, rows },
        text: () => `${title} has ${counted(rows, 'row')}.`,
      };
    }
    if (interactive && !(await this.#confirmed(name, title))) {
      cancel('Nothing was deleted.');
      process.exitCode = 130;
      return undefined;
    }
    const rows = await this.imports.deleteData(name, this.signal);
    return {
      data: { connector: name, rows },
      text: () => `Deleted ${counted(rows, 'row')} of ${title}.`,
    };
  }

  async #confirmed(name: string, title: string): Promise<boolean> {
    const rows = await this.imports.countRows(name, this.signal);
    const answer = await confirm({
      message: `Delete ${counted(rows, 'row')} of ${title}, with its files and their text?`,
      initialValue: false,
      signal: this.signal,
    });
    return !isCancel(answer) && answer;
  }
}
