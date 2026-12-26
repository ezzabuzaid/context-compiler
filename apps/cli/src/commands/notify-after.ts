import { Argument, type Command as Declaration } from 'commander';
import { z } from 'zod';

import { type NotifyLimit, Settings } from '@workspace/settings';

import { Command, type Output } from './command.ts';

const limits = [
  '1h',
  '6h',
  '1d',
  'never',
] as const satisfies readonly NotifyLimit[];

// notify after
export class NotifyAfterCommand extends Command {
  readonly name = 'after';
  readonly summary = 'Set how long a problem lasts before you hear of it';

  protected configure(declaration: Declaration): void {
    declaration.addArgument(new Argument('<limit>').choices(limits));
  }

  protected async run(declaration: Declaration): Promise<Output> {
    const limit = z.enum(limits).parse(declaration.processedArgs[0]);
    using settings = new Settings(this.imports.root);
    settings.alerts.notifyAfter(limit, new Date());
    return {
      data: { notifyAfter: limit },
      text: () =>
        limit === 'never'
          ? 'You hear of no problem.'
          : `You hear of a connector once it failed for ${limit}, and of a missing permission at once.`,
    };
  }
}
