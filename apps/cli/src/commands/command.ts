import { isatty } from 'node:tty';
import { inspect } from 'node:util';

import type { Command as Declaration } from 'commander';

import type { Imports } from '@workspace/imports';

import { SyncReport } from '../sync-report.ts';
import { json } from '../table.ts';

// What a command shows once it ran: its data as JSON for scripts, or text for
// a person at a terminal.
export type Output = {
  readonly data: unknown;
  text(): string;
};

// The skeleton every command shares. A subclass declares its arguments and
// options and runs; this decides once whether a person is at the terminal,
// shows the output for that audience, and reports a failure as commander
// reports its own, with exit status 1.
export abstract class Command {
  abstract readonly name: string;
  abstract readonly summary: string;

  // Every command reaches the connectors and their imports through the
  // mediator.
  protected readonly imports: Imports;
  // Aborts at the process's first stop request, a termination signal or a
  // crash; the process then ends by its cause once the command's cleanup ran.
  protected readonly signal: AbortSignal;

  constructor(imports: Imports, signal: AbortSignal) {
    this.imports = imports;
    this.signal = signal;
  }

  protected abstract configure(declaration: Declaration): void;

  // Commands that show their own progress, such as sync, return nothing.
  // interactive: a person is at the terminal and may be prompted; otherwise
  // output is JSON and nothing prompts.
  protected abstract run(
    declaration: Declaration,
    interactive: boolean,
  ): Promise<Output | undefined>;

  // Syncs every connector that is on, or only those named, and leaves exit
  // status 1 when one of them did not load completely.
  protected async sync(
    only: readonly string[] | undefined,
    interactive: boolean,
  ): Promise<void> {
    const loaded = await this.imports.sync(
      only,
      new SyncReport(interactive),
      this.signal,
    );
    process.exitCode = loaded ? 0 : 1;
  }

  attach(program: Declaration): void {
    const declaration = program
      .command(this.name)
      .description(this.summary)
      .option('--json', 'print JSON and never prompt');
    this.configure(declaration);
    declaration.action(async () => {
      const interactive =
        declaration.opts().json !== true &&
        isatty(process.stdin.fd) &&
        isatty(process.stdout.fd);
      try {
        const output = await this.run(declaration, interactive);
        if (output !== undefined)
          process.stdout.write(
            `${interactive ? output.text() : json(output.data, 2)}\n`,
          );
      } catch (error) {
        // A command that stopped at the stop request has no failure to show.
        if (this.signal.aborted && error === this.signal.reason) return;
        // The stack and every cause and suppressed error, so a crash of the
        // background watch names the layer that threw in its log (#7613).
        process.stderr.write(`${inspect(error, { depth: Infinity })}\n`);
        declaration.error(
          `error: ${Error.isError(error) ? error.message : String(error)}`,
        );
      }
    });
  }
}
