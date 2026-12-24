import type { Command as Declaration } from 'commander';

import type { Fact, Imports, StatusLine } from '@workspace/imports';

import { StatusTable } from '../status-table.ts';
import { json } from '../table.ts';
import { Command, type Output } from './command.ts';

function warn(unreachable: { readonly error: string }): void {
  process.stderr.write(
    `error: the warehouse cannot be reached: ${unreachable.error}\n`,
  );
}

export class StatusCommand extends Command {
  readonly name = 'status';
  readonly summary =
    'List all connectors, whether they are enabled, and their sync status';

  // What --watch says beside the connectors.
  readonly #facts: readonly Fact[];

  constructor(imports: Imports, signal: AbortSignal, facts: readonly Fact[]) {
    super(imports, signal);
    this.#facts = facts;
  }

  protected configure(declaration: Declaration): void {
    declaration.option(
      '--watch',
      'then print each connector whose status changes, until stopped',
    );
  }

  protected async run(
    declaration: Declaration,
    interactive: boolean,
  ): Promise<Output | undefined> {
    if (declaration.opts<{ watch?: true }>().watch === true) {
      await this.#watch(interactive);
      return undefined;
    }
    const status = await this.imports.status(undefined, this.signal);
    if (status.warehouse === 'unreachable') {
      warn(status);
      process.exitCode = 1;
    }
    return {
      data: { type: 'snapshot', ...status } satisfies StatusLine,
      text: () => new StatusTable(status.connectors).text(),
    };
  }

  // Ends when the reader of stdout leaves, with nobody left to tell.
  async #watch(interactive: boolean): Promise<void> {
    const reader = new AbortController();
    process.stdout.on('error', (error) => {
      if (!('code' in error) || error.code !== 'EPIPE') throw error;
      reader.abort(error);
    });
    const show = interactive
      ? rows()
      : (line: StatusLine) => {
          process.stdout.write(`${json(line, 0)}\n`);
        };
    try {
      for await (const line of this.imports.follow(
        this.#facts,
        AbortSignal.any([reader.signal, this.signal]),
      ))
        show(line);
    } catch (error) {
      if (!reader.signal.aborted || error !== reader.signal.reason) throw error;
    }
  }
}

// Shows a table for each snapshot, and a row under it for each connector that
// changed, as kubectl get --watch does. The other facts have no row there.
function rows(): (line: StatusLine) => void {
  let table = new StatusTable([]);
  return (line) => {
    switch (line.type) {
      case 'snapshot':
        table = new StatusTable(line.connectors);
        process.stdout.write(`${table.text()}\n`);
        if (line.warehouse === 'unreachable') warn(line);
        break;
      case 'connector':
        process.stdout.write(`${table.changed(line.status)}\n`);
        break;
      case 'warehouse':
        warn(line);
        break;
      default:
    }
  };
}
