import { AsyncLocalStorage } from 'node:async_hooks';

import type { Clock } from '@zukhruf/async';
import { z } from 'zod';

import {
  type CopyOutcome,
  CopyProgress,
  PassFailed,
  PassFinished,
  PassStarted,
  PassUnrecorded,
  type SyncStatus,
  type Target,
  passChannels,
  passError,
  passStatus,
} from '@eltjs/elt';
import {
  type Connector,
  CopyCleared,
  clearedChannel,
} from '@workspace/connector/connector';
import type { Settings } from '@workspace/settings';

import { keepCause } from './pass-causes.ts';

// How one pass of one connector ended, as sync reports it.
export type PassSummary = {
  readonly connector: string;
  readonly status: SyncStatus;
  readonly seconds: number;
  readonly streams: readonly {
    readonly stream: string;
    readonly written: number;
    readonly deleted: number;
    readonly errors: readonly string[];
  }[];
  readonly error: string | null;
};

// The line a sync ends with for an import (a copy the import clears to load
// again is shown as it happens, by SyncReport.cleared): how its pass ended;
// removed, its connector was turned off or given another selection while it
// ran; interrupted, the sync whose pass this one waited for stopped first; or
// watched, a sync watch keeps it current, so this sync runs no pass of it.
export type SyncLine =
  | PassSummary
  | { readonly connector: string; readonly status: 'removed' }
  | { readonly connector: string; readonly status: 'interrupted' }
  | { readonly connector: string; readonly status: 'watched' };

// The lines of an import's pass, as the process that ran it sends them to the
// syncs that wait for it.
export const syncLines: z.ZodType<readonly SyncLine[]> = z.array(
  z.union([
    z.object({
      connector: z.string(),
      status: z.enum(['succeeded', 'partial', 'failed', 'cancelled']),
      seconds: z.number(),
      streams: z.array(
        z.object({
          stream: z.string(),
          written: z.number(),
          deleted: z.number(),
          errors: z.array(z.string()),
        }),
      ),
      error: z.string().nullable(),
    }),
    z.object({
      connector: z.string(),
      status: z.enum(['removed', 'interrupted', 'watched']),
    }),
  ]),
);

// What a sync shows of each pass while it runs and once it ends, and each
// copy the import cleared to load it again.
export type PassReport = {
  progress(connector: Connector, progress: CopyProgress): void;
  passed(connector: Connector, summary: PassSummary): void;
  cleared(connector: Connector, cleared: CopyCleared): void;
};

// The ObservedPasses whose run() a pass runs in. Several connectors sync in
// one process, and Node calls a subscriber in the async context of the pass
// that publishes.
const running = new AsyncLocalStorage<ObservedPasses>();

// What a pass publishes, and what its import publishes beside it.
const channels = [...Object.values(passChannels), clearedChannel];

// How one connection's pass ended: its copies' outcomes, or the failure that
// gave it no pass.
type ConnectionPass =
  | { readonly outcomes: readonly CopyOutcome<Target>[] }
  | { readonly error: unknown };

// Hears the passes of one connector that run inside run(): it shows each
// copy's progress while it runs and each copy its import cleared, and hands
// how each connection's pass ended, once the import's sync history recorded
// it, to the subclass. It also tells every process of this Mac that a pass
// started or ended, through the settings, also when the history could not
// record the end. A connector with several sources runs one connection for
// each.
abstract class ObservedPasses implements Disposable {
  readonly #settings: Settings;
  protected readonly connector: Connector;
  protected readonly report: PassReport;
  protected readonly clock: Clock;
  readonly #started = new Map<string, number>();
  readonly #hear = (message: unknown) => {
    if (running.getStore() !== this) return;
    if (message instanceof PassStarted) {
      this.#started.set(message.connection.name, this.clock.performance.now());
      this.#passChanged();
    }
    if (message instanceof CopyProgress)
      this.report.progress(this.connector, message);
    if (message instanceof PassFinished) {
      for (const { failures } of message.outcomes)
        for (const { error } of failures)
          keepCause(this.#settings, this.connector, error);
      this.ended(message.connection.name, { outcomes: message.outcomes });
      this.#passChanged();
    }
    if (message instanceof PassUnrecorded) this.#passChanged();
    if (message instanceof PassFailed) {
      keepCause(this.#settings, this.connector, message.error);
      this.ended(message.connection.name, { error: message.error });
      this.#passChanged();
    }
    if (message instanceof CopyCleared)
      this.report.cleared(this.connector, message);
  };

  constructor(
    settings: Settings,
    connector: Connector,
    report: PassReport,
    clock: Clock,
  ) {
    this.#settings = settings;
    this.connector = connector;
    this.report = report;
    this.clock = clock;
    for (const channel of channels) channel.subscribe(this.#hear);
  }

  #passChanged(): void {
    this.#settings.tell({ kind: 'pass', connector: this.connector.name });
  }

  run<T>(load: () => Promise<T>): Promise<T> {
    return running.run(this, load);
  }

  // The seconds since the connection's pass started; a connection that gave
  // no pass took none.
  protected seconds(connection: string): number {
    const started = this.#started.get(connection);
    return started === undefined
      ? 0
      : Math.round((this.clock.performance.now() - started) / 1000);
  }

  protected abstract ended(connection: string, pass: ConnectionPass): void;

  [Symbol.dispose]() {
    for (const channel of channels) channel.unsubscribe(this.#hear);
  }
}

// A sync runs one pass of the import, whatever number of sources its
// connector reads, so it shows one line for it once every connection's pass
// ended, as status reads the import: partial when one connection's copies
// failed and another's loaded. A retry runs each connection again, and its
// pass replaces the one before.
export class SyncPasses extends ObservedPasses {
  readonly #passes = new Map<string, ConnectionPass>();
  #first = this.clock.performance.now();

  protected ended(connection: string, pass: ConnectionPass): void {
    if (this.#passes.size === 0) this.#first = this.clock.performance.now();
    this.#passes.set(connection, pass);
  }

  override async run<T>(load: () => Promise<T>): Promise<T> {
    const value = await super.run(load);
    if (this.#passes.size > 0)
      this.report.passed(
        this.connector,
        combined(
          this.connector,
          [...this.#passes.values()],
          Math.round((this.clock.performance.now() - this.#first) / 1000),
        ),
      );
    return value;
  }
}

// A watch runs a pass of a connection each time its source reports a change,
// so it shows a line for each.
export class WatchPasses extends ObservedPasses {
  protected ended(connection: string, pass: ConnectionPass): void {
    this.report.passed(
      this.connector,
      'outcomes' in pass
        ? summarize(this.connector, pass.outcomes, this.seconds(connection))
        : failed(this.connector, pass.error, 0),
    );
  }
}

// The passes of a sync's connections as one: the copies of all of them, and
// a connection that gave no pass makes the whole pass partial when another
// loaded a copy, and failed when none did.
function combined(
  connector: Connector,
  passes: readonly ConnectionPass[],
  seconds: number,
): PassSummary {
  const outcomes = passes.flatMap((pass) =>
    'outcomes' in pass ? pass.outcomes : [],
  );
  const failures = passes.flatMap((pass) => ('error' in pass ? [pass] : []));
  const loaded = summarize(connector, outcomes, seconds);
  if (failures.length === 0) return loaded;
  return {
    ...loaded,
    status:
      outcomes.length === 0 || loaded.status === 'failed'
        ? 'failed'
        : 'partial',
    error: [
      ...(loaded.error === null ? [] : [loaded.error]),
      ...failures.map(({ error }) => message(error)),
    ].join('\n'),
  };
}

function summarize(
  connector: Connector,
  outcomes: readonly CopyOutcome<Target>[],
  seconds: number,
): PassSummary {
  const error = passError(outcomes);
  return {
    connector: connector.name,
    status: passStatus(outcomes),
    seconds,
    streams: outcomes.map(({ copy, count, deleted, failures }) => ({
      stream: copy.from.name,
      written: count,
      deleted,
      errors: failures.map(({ error }) => message(error)),
    })),
    error: error === null ? null : message(error),
  };
}

export function failed(
  connector: Connector,
  error: unknown,
  seconds: number,
): PassSummary {
  return {
    connector: connector.name,
    status: 'failed',
    seconds,
    streams: [],
    error: message(error),
  };
}

const message = (error: unknown) =>
  Error.isError(error) ? error.message : String(error);
