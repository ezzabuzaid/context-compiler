import { AsyncLocalStorage } from 'node:async_hooks';
import { inspect } from 'node:util';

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
  UpstreamChanged,
  passChannels,
  passStatus,
} from '@eltjs/elt';
import {
  type Connector,
  CopyCleared,
  type ImportOutcome,
  clearedChannel,
} from '@workspace/connector/connector';
import type { Settings } from '@workspace/settings';

import { PassCauses } from './pass-causes.ts';
import { PassProgressReport } from './status/progress.ts';
import { streamFailures } from './status/stream-failures.ts';

// How one pass of one connector ended, as sync reports it.
export type PassSummary = PassEnd & {
  readonly connector: string;
  readonly seconds: number;
  readonly streams: readonly {
    readonly stream: string;
    readonly written: number;
    readonly deleted: number;
    readonly errors: readonly string[];
  }[];
};

// error: what did not load and why, in the words of status. superseded: another
// run of the import, as one with another store, claimed its checkpoints, so this
// pass stopped.
type PassEnd =
  | { readonly status: 'succeeded'; readonly error: null }
  | { readonly status: 'partial' | 'superseded'; readonly error: string }
  | { readonly status: 'failed'; readonly error: string };

type Failed = Extract<PassSummary, { readonly status: 'failed' }>;

// When a pass ended, as the sync history has it. unknown: the history has the
// pass, but the read of its end failed.
type EndTime =
  | { readonly endedAt: string; readonly end?: undefined }
  | { readonly end: 'unknown'; readonly endedAt?: undefined };

// How a sync ended for an import that it ran: by its pass, or by a failure with
// no pass that the sync history recorded.
export type SyncEnd =
  | (PassSummary & EndTime)
  | (Failed & { readonly endedAt?: undefined; readonly end?: undefined });

// Why an import has no end of its own: removed, its connector was turned off or
// given another selection while it ran; interrupted, the sync whose pass this
// one waited for stopped first; or watched, a sync watch keeps it current, so
// this sync runs no pass of it.
export type Skip = {
  readonly connector: string;
  readonly status: 'removed' | 'interrupted' | 'watched';
};

// The line a sync ends with for an import (a copy the import clears to load
// again is shown as it happens, by SyncReport.cleared).
export type SyncLine = SyncEnd | Skip;

const passSummary = z.object({
  connector: z.string(),
  seconds: z.number(),
  streams: z.array(
    z.object({
      stream: z.string(),
      written: z.number(),
      deleted: z.number(),
      errors: z.array(z.string()),
    }),
  ),
});

const absent = z.undefined().optional();

const endTime = z.union([
  z.object({ endedAt: z.string(), end: absent }),
  z.object({ end: z.literal('unknown'), endedAt: absent }),
]);

// The lines of an import's pass, as the process that ran it sends them to the
// syncs that wait for it.
export const syncLines: z.ZodType<readonly SyncLine[]> = z.array(
  z.union([
    passSummary
      .extend({ status: z.literal('succeeded'), error: z.null() })
      .and(endTime),
    passSummary
      .extend({
        status: z.enum(['partial', 'failed', 'superseded']),
        error: z.string(),
      })
      .and(endTime),
    passSummary.extend({
      status: z.literal('failed'),
      error: z.string(),
      endedAt: absent,
      end: absent,
    }),
    z.object({
      connector: z.string(),
      status: z.enum(['removed', 'interrupted', 'watched']),
    }),
  ]),
);

// What a sync shows of each pass while it runs and once it ends, and each
// copy the import cleared to load it again. A connector that is not loaded has
// no pass, but its sync ends too.
export type PassReport<End extends PassSummary> = {
  progress(connector: Connector, progress: CopyProgress): void;
  passed(connector: Pick<Connector, 'name' | 'title'>, summary: End): void;
  cleared(connector: Connector, cleared: CopyCleared): void;
};

// The ObservedPasses whose run() a pass runs in. Several connectors sync in
// one process, and Node calls a subscriber in the async context of the pass
// that publishes.
const running = new AsyncLocalStorage<object>();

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
// started or ended, and what it does meanwhile, through the settings, also when
// the history could not record the end, and, apart from the passes, that what a
// source answers of its upstream changed, as when its app was opened or closed.
// A connector with several sources runs one connection for each.
abstract class ObservedPasses<End extends PassSummary> implements Disposable {
  readonly #settings: Settings;
  protected readonly connector: Connector;
  protected readonly report: PassReport<End>;
  protected readonly clock: Clock;
  readonly #started = new Map<string, number>();
  readonly #progress: PassProgressReport;
  readonly #causes: PassCauses;
  readonly #hear = (message: unknown) => {
    if (running.getStore() !== this) return;
    if (message instanceof PassStarted) {
      this.#started.set(message.connection.name, this.clock.performance.now());
      this.#progress.started(message);
      this.#causes.started(message.connection);
      this.#passChanged();
    }
    if (message instanceof CopyProgress) {
      this.#progress.heard(message);
      this.report.progress(this.connector, message);
    }
    if (message instanceof PassFinished || message instanceof PassUnrecorded)
      this.#progress.ended(message.connection);
    if (message instanceof PassFinished) {
      this.#causes.ended(message.connection, message.outcomes);
      this.ended(message.connection.name, { outcomes: message.outcomes });
      this.#passChanged();
    }
    if (message instanceof PassUnrecorded) {
      if (message.end.kind === 'read')
        this.unrecorded(message.connection.name, message.end.outcomes);
      this.#passChanged();
    }
    if (message instanceof PassFailed) {
      this.#causes.failed(message.connection, message.error);
      this.ended(message.connection.name, { error: message.error });
      this.#passChanged();
    }
    if (message instanceof UpstreamChanged)
      this.#settings.tell({ kind: 'upstream', connector: this.connector.name });
    if (message instanceof CopyCleared)
      this.report.cleared(this.connector, message);
  };

  constructor(
    settings: Settings,
    connector: Connector,
    report: PassReport<End>,
    clock: Clock,
  ) {
    this.#settings = settings;
    this.connector = connector;
    this.report = report;
    this.clock = clock;
    this.#progress = new PassProgressReport(settings, connector.name);
    this.#causes = new PassCauses(settings, connector);
    for (const channel of channels) channel.subscribe(this.#hear);
  }

  #passChanged(): void {
    this.#settings.tell({ kind: 'pass', connector: this.connector.name });
  }

  async run(load: () => Promise<ImportOutcome>): Promise<ImportOutcome> {
    try {
      return await running.run(this, load);
    } finally {
      await this.#progress.settled();
    }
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

  // What a connection's pass loaded whose end the history could not record. elt
  // runs it again, or ends with the history's error.
  protected unrecorded(
    _connection: string,
    _outcomes: readonly CopyOutcome<Target>[],
  ): void {}

  [Symbol.dispose]() {
    for (const channel of channels) channel.unsubscribe(this.#hear);
  }
}

// A sync runs one pass of the import, whatever number of sources its
// connector reads, so it shows one line for it once every connection's pass
// ended, as status reads the import: partial when one connection's copies
// failed and another's loaded. A retry reads again only the copies that did not
// load, so its pass is added to the one before; after a pass whose end the
// history could not record it finds nothing new, and the rows are those of that
// pass. A connector that was removed meanwhile has no line of its passes: that
// it was removed is how its sync ended, and the import's outcome says it.
export class SyncPasses extends ObservedPasses<SyncEnd> {
  readonly #passes = new Map<string, ConnectionPass>();
  // How the newest pass of each connection ended, as the history has it.
  readonly #newest = new Map<string, SyncStatus>();
  readonly #readEnd: (
    newest: ReadonlyMap<string, SyncStatus>,
  ) => Promise<string>;
  readonly #signal: AbortSignal;
  #first = this.clock.performance.now();

  // readEnd: reads when these passes ended, since elt does not say it (elt
  // #11219). signal: stops that read.
  constructor(
    settings: Settings,
    connector: Connector,
    report: PassReport<SyncEnd>,
    clock: Clock,
    readEnd: (newest: ReadonlyMap<string, SyncStatus>) => Promise<string>,
    signal: AbortSignal,
  ) {
    super(settings, connector, report, clock);
    this.#readEnd = readEnd;
    this.#signal = signal;
  }

  protected ended(connection: string, pass: ConnectionPass): void {
    this.#newest.set(
      connection,
      'outcomes' in pass ? passStatus(pass.outcomes) : 'failed',
    );
    if (this.#passes.size === 0) this.#first = this.clock.performance.now();
    const before = this.#passes.get(connection);
    this.#passes.set(
      connection,
      before === undefined ? pass : retried(before, pass),
    );
  }

  protected override unrecorded(
    connection: string,
    outcomes: readonly CopyOutcome<Target>[],
  ): void {
    this.ended(connection, { outcomes });
  }

  override async run(
    load: () => Promise<ImportOutcome>,
  ): Promise<ImportOutcome> {
    const outcome = await super.run(load);
    if (outcome.status !== 'removed' && this.#passes.size > 0) {
      const summary = combined(
        this.connector,
        [...this.#passes.values()],
        Math.round((this.clock.performance.now() - this.#first) / 1000),
      );
      const end = await this.#endTime();
      this.report.passed(this.connector, { ...summary, ...end });
    }
    return outcome;
  }

  // The passes loaded what they loaded whatever this read gives, so one that
  // fails, as when the network drops, is a warning.
  async #endTime(): Promise<EndTime> {
    try {
      return { endedAt: await this.#readEnd(this.#newest) };
    } catch (error) {
      this.#signal.throwIfAborted();
      process.emitWarning('The end of a pass could not be read', {
        type: 'PassEndWarning',
        code: 'CONTEXT_COMPILER_PASS_END',
        detail: inspect(error),
      });
      return { end: 'unknown' };
    }
  }
}

// A watch runs a pass of a connection each time its source reports a change,
// so it shows a line for each but those that were stopped, as by a sleep.
export class WatchPasses extends ObservedPasses<PassSummary> {
  protected ended(connection: string, pass: ConnectionPass): void {
    if ('error' in pass)
      this.report.passed(this.connector, failed(this.connector, pass.error));
    else if (passStatus(pass.outcomes) !== 'cancelled')
      this.report.passed(
        this.connector,
        summarize(this.connector, pass.outcomes, this.seconds(connection)),
      );
  }
}

// A connection's passes as one: how each copy ended last, with all that its
// passes loaded, as the run of elt sums its attempts. A copy of the sum in
// Pipeline.#attempts of elt's core/pipeline.ts, which gives it to no
// subscriber: change both.
function retried(
  before: ConnectionPass,
  after: ConnectionPass,
): ConnectionPass {
  if ('error' in before || 'error' in after) return after;
  const outcomes = new Map(
    before.outcomes.map((outcome) => [outcome.copy, outcome]),
  );
  for (const outcome of after.outcomes) {
    const { count, deleted } = outcomes.get(outcome.copy) ?? {
      count: 0,
      deleted: 0,
    };
    outcomes.set(outcome.copy, {
      ...outcome,
      count: count + outcome.count,
      deleted: deleted + outcome.deleted,
    });
  }
  return { outcomes: [...outcomes.values()] };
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
  const streams = outcomes.map(({ copy, count, deleted, failures }) => ({
    stream: copy.from.name,
    written: count,
    deleted,
    errors: failures.map(({ error }) => message(error)),
  }));
  return {
    connector: connector.name,
    ...passEnd(passStatus(outcomes), streams),
    seconds,
    streams,
  };
}

// A sync gives no summary of a pass that a stop cancelled: it rejects, or says
// that the connector was removed. So a cancelled one lost a checkpoint.
function passEnd(status: SyncStatus, streams: PassSummary['streams']): PassEnd {
  if (status === 'succeeded') return { status, error: null };
  return {
    status: status === 'cancelled' ? 'superseded' : status,
    error: streamFailures(
      streams
        .filter(({ errors }) => errors.length > 0)
        .map(({ stream, errors }) => ({ stream, error: errors.join('\n') })),
    ),
  };
}

// A failure with no pass that the sync history recorded.
export function failed(
  { name }: Pick<Connector, 'name'>,
  error: unknown,
): Failed {
  return {
    connector: name,
    status: 'failed',
    seconds: 0,
    streams: [],
    error: message(error),
  };
}

const message = (error: unknown) =>
  Error.isError(error) ? error.message : String(error);
