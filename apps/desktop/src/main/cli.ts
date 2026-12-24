import { Command, ExitError } from '@zukhruf/process';
import { z } from 'zod';

import type { ConnectorStatus } from '../desktop-api.ts';

const instant = z.iso.datetime({ offset: true }).nullable();
const shownState = z.enum([
  'never',
  'succeeded',
  'partial',
  'failed',
  'running',
]);

const statuses: z.ZodType<readonly ConnectorStatus[]> = z.array(
  z.discriminatedUnion('enabled', [
    z.object({
      connector: z.string(),
      title: z.string(),
      enabled: z.literal(false),
    }),
    z.object({
      connector: z.string(),
      title: z.string(),
      enabled: z.literal(true),
      selection: z.string(),
      state: shownState,
      completedAt: instant,
      lastSuccessAt: instant,
      currentAsOf: instant,
      error: z.string().nullable(),
      streams: z.array(
        z.object({
          stream: z.string(),
          state: shownState,
          lastSuccessAt: instant,
          currentAsOf: instant,
        }),
      ),
    }),
  ]),
);

// What status prints when it exits with 0. When it cannot reach the warehouse
// it exits with 1, so that snapshot never comes here.
const snapshot = z.object({
  type: z.literal('snapshot'),
  warehouse: z.literal('reachable'),
  connectors: z.unknown(),
});

// The context-compiler CLI as the app runs it: one process per call, its
// --json output parsed by one schema per command. The app never imports CLI
// code; only this JSON crosses.
export class Cli {
  readonly #argv: readonly [string, ...string[]];
  readonly #env: NodeJS.ProcessEnv;

  // argv: the CLI's executable and the arguments before each command, such
  // as node with the entry script of a checkout.
  constructor(argv: readonly [string, ...string[]], env: NodeJS.ProcessEnv) {
    this.#argv = argv;
    this.#env = env;
  }

  async status(signal: AbortSignal): Promise<readonly ConnectorStatus[]> {
    const printed = await this.#run(['status'], signal);
    return statuses.parse(snapshot.parse(JSON.parse(printed)).connectors);
  }

  async #run(args: readonly string[], signal: AbortSignal): Promise<string> {
    const [file, ...leading] = this.#argv;
    const name = `context-compiler ${args.join(' ')}`;
    const run = await new Command(file, [...leading, ...args, '--json'], {
      name,
      env: this.#env,
      clock: globalThis,
    }).run({ signal });
    if (run.exitCode !== 0) throw new ExitError(name, run);
    return run.stdout;
  }
}
