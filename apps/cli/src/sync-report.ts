import { type SpinnerResult, intro, log, outro, spinner } from '@clack/prompts';

import type { CopyProgress } from '@eltjs/elt';
import type { Connector, CopyCleared } from '@workspace/connector/connector';
import type { PassSummary, SyncObserver } from '@workspace/imports';

import { counted, json } from './table.ts';

const count = new Intl.NumberFormat('en');

// How a sync ended for a connector that it did not skip.
type SyncEnd = Parameters<SyncObserver['passed']>[1];

// Shows a sync as it runs: one spinner naming every stream still reading with
// what it has read so far, a line per connector whose pass another sync runs,
// and a line per connector as each pass ends or is skipped, or that is not
// loaded. Without a terminal, one JSON line for each of these.
export class SyncReport implements SyncObserver {
  readonly interactive: boolean;
  // What the spinner says while no stream reads.
  protected readonly idle: string = 'Reading';
  // Whether the spinner comes back between passes, while no stream reads.
  protected readonly spinsWhenIdle: boolean = false;
  protected readonly interruption: string = 'Sync interrupted';
  readonly #reading = new Map<string, string>();
  #spinner: SpinnerResult | Hidden = new Hidden();
  #shownAt = 0;
  // The connectors whose pass did not load completely.
  readonly #incomplete = new Set<string>();

  constructor(interactive: boolean) {
    this.interactive = interactive;
  }

  start(): void {
    if (!this.interactive) return;
    intro('Context Compiler sync');
    this.#spin();
  }

  progress(connector: Connector, { copy, status, emitted }: CopyProgress) {
    if (!this.interactive) return;
    const key = `${connector.name}:${copy.from.name}`;
    if (status === 'running')
      this.#reading.set(
        key,
        `${connector.title} ${copy.from.name} ${count.format(emitted.count + emitted.deleted)}`,
      );
    else this.#reading.delete(key);
    if (performance.now() - this.#shownAt > 100) this.#show();
  }

  passed(
    { name, title }: Pick<Connector, 'name' | 'title'>,
    summary: PassSummary,
  ): void {
    if (summary.status !== 'succeeded') this.#incomplete.add(name);
    this.line(summary, () => {
      const written = summary.streams.reduce(
        (total, { written, deleted }) => total + written + deleted,
        0,
      );
      const line = `${title.padEnd(10)} ${written === 0 ? 'no changes' : counted(written, 'row')} · ${counted(summary.streams.length, 'stream')} · ${summary.seconds}s`;
      if (summary.error === null) log.success(line);
      else log.warn(`${title.padEnd(10)} ${summary.status} · ${summary.error}`);
    });
  }

  // A copy whose stream changed since its import last loaded it: the import
  // dropped its rows and loads it again from the start, and the line says why.
  cleared({ name, title }: Connector, { copy, error }: CopyCleared): void {
    this.line(
      {
        connector: name,
        stream: copy.from.name,
        status: 'cleared',
        error: error.message,
      },
      () =>
        log.warn(
          `${title.padEnd(10)} ${copy.from.name} cleared to load again from the start · ${error.message}`,
        ),
    );
  }

  // The spinner comes back after the line, so a sync that only waits still
  // shows it runs, and Ctrl-C stops it the same way.
  joined({ title }: Connector): void {
    if (!this.interactive) return;
    this.#spinner.clear();
    log.info(`${title.padEnd(10)} a sync is importing it · waiting…`);
    this.#spin();
  }

  skipped(
    { name, title }: Pick<Connector, 'name' | 'title'>,
    why: 'removed' | 'interrupted' | 'watched',
  ): void {
    if (why === 'interrupted') this.#incomplete.add(name);
    this.line({ connector: name, status: why }, () => {
      if (why === 'interrupted')
        log.warn(
          `${title.padEnd(10)} interrupted · the sync importing it stopped`,
        );
      else if (why === 'watched')
        log.info(
          `${title.padEnd(10)} kept current by context-compiler sync watch`,
        );
      else
        log.info(
          `${title.padEnd(10)} stopped · turned off or given another selection`,
        );
    });
  }

  finish(): void {
    if (!this.interactive) return;
    this.#spinner.clear();
    outro(this.closing());
  }

  protected closing(): string {
    return this.#incomplete.size > 0
      ? 'Some connectors did not load completely.'
      : 'All connectors current.';
  }

  // Cancelling the spinner hands the terminal back: the cursor shows again and
  // keys echo.
  interrupted(): void {
    this.#spinner.cancel(this.interruption);
  }

  // One line about an import: its JSON without a terminal; otherwise shown in
  // place of the spinner, which comes back while a stream still reads.
  protected line(data: object, show: () => void): void {
    if (!this.interactive) {
      process.stdout.write(`${json(data, 0)}\n`);
      return;
    }
    this.#spinner.clear();
    this.#spinner = new Hidden();
    show();
    if (this.#reading.size > 0 || this.spinsWhenIdle) this.#spin();
  }

  // Without its guide, a spinner leaves no bar behind when cleared, so each
  // pass's line follows the last.
  #spin(): SpinnerResult {
    const shown = spinner({ withGuide: false });
    shown.start(this.#status());
    this.#spinner = shown;
    return shown;
  }

  #show(): void {
    this.#shownAt = performance.now();
    const shown =
      this.#spinner instanceof Hidden ? this.#spin() : this.#spinner;
    shown.message(this.#status());
  }

  #status(): string {
    return [...this.#reading.values()].join(' · ') || this.idle;
  }
}

type UnknownEnd = { readonly end: 'unknown'; readonly endedAt?: undefined };

// endedAt: when its pass ended, which for one that loaded is the last success
// that the status shows. unknown: it ended, but when could not be read.
type EndTime =
  { readonly endedAt: string; readonly end?: undefined } | UnknownEnd;

// How a sync ended for one connector. The desktop app reads it.
type SyncOutcome = { readonly connector: string } &
  // rows: the records that the warehouse accepted, also those it already held.
  (
    | ({ readonly kind: 'loaded'; readonly rows: number } & EndTime)
    | ({
        readonly kind: 'partial';
        readonly rows: number;
        readonly error: string;
      } & EndTime)
    | ({
        readonly kind: 'failed';
        // Whether the import before failed with the same error.
        readonly sameAsBefore: boolean;
      } & Failure)
    | { readonly kind: 'stopped'; readonly why: 'removed' | 'interrupted' }
    // Another run claimed its checkpoints, as a sync with another store does.
    | ({
        readonly kind: 'stopped';
        readonly why: 'superseded';
        readonly error: string;
      } & EndTime)
  );

// With neither endedAt nor end, it failed with no pass that the sync history
// recorded.
export type Failure = { readonly error: string } & (
  | { readonly endedAt?: string | undefined; readonly end?: undefined }
  | UnknownEnd
);

// Answers a sync that a program asked for: one JSON line with the outcome of
// each connector once its pass ended. That of one that failed waits for
// tellFailed, since only the status and the settings know how the one before
// ended.
export class SyncAnswer extends SyncReport {
  readonly #failed = new Map<string, Failure>();
  readonly #ended = new Set<string>();

  constructor() {
    super(false);
  }

  // The connectors that failed, by name.
  get failed(): ReadonlyMap<string, Failure> {
    return this.#failed;
  }

  // Whether the sync said how it ended for a connector.
  get ended(): boolean {
    return this.#ended.size > 0;
  }

  override passed(
    { name }: Pick<Connector, 'name' | 'title'>,
    end: SyncEnd,
  ): void {
    this.#ended.add(name);
    const rows = end.streams.reduce((total, { written }) => total + written, 0);
    switch (end.status) {
      case 'succeeded':
        tell({ connector: name, kind: 'loaded', rows, ...endTime(end) });
        return;
      case 'partial':
        tell({
          connector: name,
          kind: 'partial',
          rows,
          error: end.error,
          ...endTime(end),
        });
        return;
      case 'superseded':
        tell({
          connector: name,
          kind: 'stopped',
          why: end.status,
          error: end.error,
          ...endTime(end),
        });
        return;
      case 'failed':
        this.#failed.set(
          name,
          end.end === undefined
            ? { error: end.error, endedAt: end.endedAt }
            : { error: end.error, end: end.end },
        );
    }
  }

  override skipped(
    connector: Pick<Connector, 'name' | 'title'>,
    why: 'removed' | 'interrupted' | 'watched',
  ): void {
    this.#ended.add(connector.name);
    // No pass ran, so there is no outcome.
    if (why === 'watched') super.skipped(connector, why);
    else tell({ connector: connector.name, kind: 'stopped', why });
  }

  tellFailed(
    sameAsBefore: (connector: string, failure: Failure) => boolean,
  ): void {
    for (const [connector, failure] of this.#failed)
      tell({
        connector,
        kind: 'failed',
        ...failure,
        sameAsBefore: sameAsBefore(connector, failure),
      });
  }
}

function endTime(end: EndTime): EndTime {
  return end.end === undefined ? { endedAt: end.endedAt } : { end: end.end };
}

function tell(outcome: SyncOutcome): void {
  process.stdout.write(`${json(outcome, 0)}\n`);
}

// No spinner shows: before the sync starts, without a terminal, and after a
// line while no stream reads.
class Hidden {
  clear(): void {}
  cancel(_message: string): void {}
}
