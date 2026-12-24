import { Argument, type Command as Declaration } from 'commander';
import { z } from 'zod';

import { type Problem, Settings } from '@workspace/settings';

import { Command, type Output } from './command.ts';

const kinds = [
  'connector',
  'permission',
] as const satisfies readonly Problem['kind'][];

// notify snooze: a kind and a name, since contacts names a connector and a
// permission.
export class SnoozeCommand extends Command {
  readonly name = 'snooze';
  readonly summary = 'Hear nothing of a problem for a day';

  protected configure(declaration: Declaration): void {
    declaration
      .addArgument(new Argument('<kind>').choices(kinds))
      .argument(
        '<name>',
        'the connector that fails or the permission that is missing',
      );
  }

  protected async run(declaration: Declaration): Promise<Output> {
    const [kind, name] = z
      .tuple([z.enum(kinds), z.string()])
      .parse(declaration.processedArgs);
    const until = new Date(Date.now() + 24 * 60 * 60 * 1000);
    using settings = new Settings(this.imports.root);
    settings.alerts.snooze({ kind, name }, until);
    return {
      data: { kind, name, until: until.toISOString() },
      text: () =>
        `Snoozed the ${kind} ${name} until ${until.toLocaleString()}.`,
    };
  }
}
