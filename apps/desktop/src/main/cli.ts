import { Readable } from 'node:stream';

import { JsonLinesDecoder } from '@zukhruf/json';
import { Command, ExitError } from '@zukhruf/process';
import { z } from 'zod';

import type { ConnectorStatus, KnownConnector } from '../desktop-api.ts';

const instant = z.iso.datetime({ offset: true }).nullable();
const shownState = z.enum([
  'never',
  'succeeded',
  'partial',
  'failed',
  'running',
]);

const connectorStatus: z.ZodType<ConnectorStatus> = z.discriminatedUnion(
  'enabled',
  [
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
  ],
);

const knownConnector: z.ZodType<KnownConnector> = z.object({
  connector: z.string(),
  title: z.string(),
  enabled: z.boolean(),
});

// One line of status --watch --json, as apps/cli/README.md describes them.
const statusLine = z.discriminatedUnion('type', [
  z.discriminatedUnion('warehouse', [
    z.object({
      type: z.literal('snapshot'),
      warehouse: z.literal('reachable'),
      connectors: z.array(connectorStatus),
    }),
    z.object({
      type: z.literal('snapshot'),
      warehouse: z.literal('unreachable'),
      error: z.string(),
      connectors: z.array(knownConnector),
    }),
  ]),
  z.object({ type: z.literal('connector'), status: connectorStatus }),
  z.object({
    type: z.literal('warehouse'),
    state: z.literal('unreachable'),
    error: z.string(),
  }),
]);

export type StatusLine = z.infer<typeof statusLine>;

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
  // the process throws.
  async *watchStatus(signal: AbortSignal): AsyncGenerator<StatusLine, never> {
    const [file, ...leading] = this.#argv;
    const name = 'context-compiler status --watch';
    // stdout as bytes: lines() keeps every line as long as the process runs.
    await using run = await new Command(
      file,
      [...leading, 'status', '--watch', '--json'],
      { name, env: this.#env, clock: globalThis },
    ).start({ stdin: 'ignore', stdout: 'stream', signal });
    const lines = Readable.toWeb(run.stdout).pipeThrough(
      new JsonLinesDecoder(),
    );
    for await (const line of lines) yield statusLine.parse(line);
    throw new ExitError(name, {
      ...(await run.ended),
      stderr: run.stderrTail(),
    });
  }
}
