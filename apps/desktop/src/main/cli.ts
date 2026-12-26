import { Readable } from 'node:stream';

import { JsonLinesDecoder } from '@zukhruf/json';
import { Command, ExitError } from '@zukhruf/process';
import { ZodError, type z } from 'zod';

import type { StatusLine } from '../contract/feed.ts';
import { failure, failureLine } from './schemas/answers.ts';
import { statusLine } from './schemas/lines.ts';

// The context-compiler CLI as the app runs it: its --json output parsed by one
// schema per command. The app never imports CLI code; only this JSON crosses.
export class Cli {
  readonly #argv: readonly [string, ...string[]];
  readonly #env: NodeJS.ProcessEnv;

  // argv: the CLI's executable and the arguments before each command, such
  // as node with the entry script of a checkout.
  constructor(argv: readonly [string, ...string[]], env: NodeJS.ProcessEnv) {
    this.#argv = argv;
    this.#env = env;
  }

  // The whole status, then each change, from one process that runs until
  // signal aborts or the reader leaves. It has no end of its own, so an end of
  // the process throws the error that the CLI printed, or else how the process
  // ended.
  async *watchStatus(signal: AbortSignal): AsyncGenerator<StatusLine, never> {
    const { name, command } = this.#command(['status', '--watch']);
    // stdout as bytes: lines() keeps every line as long as the process runs.
    await using run = await command.start({
      stdin: 'ignore',
      stdout: 'stream',
      signal,
    });
    const lines = Readable.toWeb(run.stdout).pipeThrough(
      new JsonLinesDecoder(),
    );
    let failed: string | undefined;
    try {
      for await (const line of lines) {
        const last = failureLine.safeParse(line);
        if (last.success) failed = last.data.error;
        else yield statusLine.parse(line);
      }
    } catch (error) {
      if (!(error instanceof SyntaxError || error instanceof ZodError))
        throw error;
      throw new Error(`${name} printed a line that this app cannot read.`, {
        cause: error,
      });
    }
    const exit = new ExitError(name, {
      ...(await run.ended),
      stderr: run.stderrTail(),
    });
    throw failed === undefined ? exit : new Error(failed, { cause: exit });
  }

  // Runs one command to its end and gives what answer reads from that end. An
  // end that answer does not take throws the error that the CLI printed, or
  // else how the process ended.
  async run<T>(
    args: readonly string[],
    answer: z.ZodType<T>,
    signal: AbortSignal,
  ): Promise<T> {
    const { name, command } = this.#command(args);
    const ended = await command.run({ signal });
    const answered = await answer.safeParseAsync(ended);
    if (answered.success) return answered.data;
    if (ended.exitCode === 0)
      throw new Error(`${name} printed an answer that this app cannot read.`, {
        cause: answered.error,
      });
    const exit = new ExitError(name, ended);
    const failed = await failure.safeParseAsync(ended);
    throw failed.success ? new Error(failed.data.error, { cause: exit }) : exit;
  }

  #command(args: readonly string[]): {
    readonly name: string;
    readonly command: Command;
  } {
    const [file, ...leading] = this.#argv;
    const name = ['context-compiler', ...args].join(' ');
    return {
      name,
      command: new Command(file, [...leading, ...args, '--json'], {
        name,
        env: this.#env,
        clock: globalThis,
        // A stop of background sync that has begun finishes after the signal:
        // its job can take 7 s to end, and a killed CLI leaves the job file,
        // which macOS loads again at login. Under the quit's 10 s.
        grace: 9000,
      }),
    };
  }
}
