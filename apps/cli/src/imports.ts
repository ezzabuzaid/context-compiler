import { addAbortListener } from 'node:events';
import { rmSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { SemaphoreSlim } from '@zukhruf/async';
import { SqliteElection } from '@zukhruf/election';
import type { PowerHelper } from '@zukhruf/powerd';
import { SingleFlight } from '@zukhruf/single-flight';
import {
  FlightFailedError,
  FlightInterruptedError,
  SocketStore,
} from '@zukhruf/single-flight/socket';
import postgres from 'postgres';

import {
  EscalatedFailure,
  type PassState,
  type PassStatus,
  Pipeline,
  type StreamPassStatus,
  combinedPass,
  recordedPassStatus,
  recordedStreamStatus,
} from '@eltjs/elt';
import {
  PostgresSyncHistory,
  grantReading,
  postgresSession,
  warehouse as warehouseDeclaration,
} from '@eltjs/elt-postgresql';
import type { ImportScope } from '@eltjs/source-apple-macos/import-scope';
import { userConnectors } from '@workspace/connector-manifest/user-connectors';
import type { ChoiceOptions, Connector } from '@workspace/connector/connector';
import {
  type SavedSelections,
  type Selection,
  Settings,
  selectionProblems,
} from '@workspace/settings';

import type { BackgroundWatch } from './background-watch.ts';
import { FullWakes } from './full-wakes.ts';
import type { Parsing } from './parsing.ts';
import { describe, stopBegan, stopStep } from './stop-timeline.ts';
import {
  type PassReport,
  type PassSummary,
  type SyncLine,
  SyncPasses,
  WatchPasses,
  failed,
  syncLines,
} from './sync.ts';

// Shows a sync from its start to its finish or interruption, each pass in
// between, each import whose pass another sync runs, which this one waits for,
// and each import it did not finish: removed, its connector was turned off or
// given another selection while it ran; interrupted, the sync it waited for
// stopped first; watched, a sync watch keeps it current.
export type SyncObserver = PassReport & {
  start(): void;
  joined(connector: Connector): void;
  skipped(
    connector: Connector,
    why: 'removed' | 'interrupted' | 'watched',
  ): void;
  finish(): void;
  interrupted(): void;
};

// Shows a watch as a sync, and also each import it waits to own while another
// process does, each import whose watch stopped on its own, and each time it
// has nothing to watch until a connector is turned on.
export type WatchObserver = SyncObserver & {
  waiting(connector: Connector): void;
  stopped(connector: Connector): void;
  unselected(): void;
};

// How soon a watch hears that a connector was turned on.
const followMs = 1_000;

// One enabled connector's import, as a sync or a watch runs it, and where it
// shows each line.
type ImportRun = {
  readonly settings: Settings;
  readonly flights: SingleFlight<readonly SyncLine[]>;
  readonly connector: Connector;
  readonly selection: Selection;
  readonly show: (line: SyncLine) => void;
};

export type { Selection };

// What status says of a connector or a stream: how its newest pass ended that
// was not stopped, or that it runs. A stop, such as a restart, a sleep or
// Ctrl-C, says nothing about either, so never also means that each pass was
// stopped.
type ShownState = 'never' | Exclude<PassState, 'cancelled'>;

export type ConnectorStatus = {
  readonly connector: string;
  readonly title: string;
  readonly enabled: boolean;
  // The saved selection, on or off: in words, and as data. null: never set up.
  readonly selection: string | null;
  readonly scope: ImportScope | null;
  readonly includeAttachments: boolean | null;
  // null: disabled.
  readonly state: ShownState | null;
  readonly completedAt: string | null;
  readonly lastSuccessAt: string | null;
  // When what it loaded last matched the app's store, as a watch keeps it,
  // no later than when the app last wrote a store it writes only at times.
  readonly currentAsOf: string | null;
  readonly error: string | null;
  readonly streams: readonly {
    readonly stream: string;
    readonly state: ShownState;
    readonly lastSuccessAt: string | null;
    readonly currentAsOf: string | null;
  }[];
};

// The CLI's imports: the mediator every command goes through. It knows the
// connectors and keeps their selections in settings.sqlite in the chosen
// directory, with each selection's folder for the locks of its import, and
// every import loads into the one warehouse, which keeps their rows, files,
// checkpoints and sync history. Everything there can be rebuilt by syncing
// again.
export class Imports {
  readonly root: string;
  readonly connectors: readonly Connector[];
  readonly #warehouse: string;
  readonly #parsing: Parsing;
  readonly #background: BackgroundWatch;
  readonly #power: PowerHelper;

  constructor(
    connectors: readonly Connector[],
    directory: string,
    warehouse: string,
    parsing: Parsing,
    background: BackgroundWatch,
    power: PowerHelper,
  ) {
    this.connectors = connectors;
    this.root = resolve(directory);
    this.#warehouse = warehouse;
    this.#parsing = parsing;
    this.#background = background;
    this.#power = power;
  }

  get names(): string[] {
    return this.connectors.map(({ name }) => name);
  }

  connector(name: string): Connector {
    const connector = this.#loaded(name);
    if (connector === undefined) throw new Error(`Unknown connector ${name}`);
    return connector;
  }

  #loaded(name: string): Connector | undefined {
    return this.connectors.find((candidate) => candidate.name === name);
  }

  // What a connector can be narrowed to; opening it is also what makes macOS
  // ask for access. signal stops it.
  async options(name: string, signal: AbortSignal): Promise<ChoiceOptions[]> {
    return this.connector(name).listChoices(signal);
  }

  saved(): SavedSelections {
    using settings = new Settings(this.root);
    return settings.saved();
  }

  // Saves the selections of the connectors it names and turns them on; every
  // other connector stays as it is. A connector whose selection changed, on
  // or off, loses its import: what it loaded into the warehouse is cleared
  // first, so the next sync reads it again from the start, since its
  // checkpoints do not say which selection they are of; a sync importing it
  // now stops, and the next setup or sync removes that import's folder. A
  // clear that fails, as when Google or Instagram cannot be reached to build
  // the import's copies, fails the setup and saves nothing. signal stops the
  // discovery of the copies to clear.
  async select(
    selections: readonly Selection[],
    signal: AbortSignal,
  ): Promise<void> {
    using settings = new Settings(this.root);
    const facts = (name: string) => this.connector(name);
    // Checked before the clear, which settings.select cannot undo.
    const problems = selectionProblems(selections, facts);
    if (problems.length > 0) throw new Error(problems.join('\n'));
    await this.#declare();
    const { enabled, disabled } = settings.saved();
    for (const previous of [...enabled, ...disabled]) {
      const directory = settings.directory(previous);
      const next = selections.find(
        ({ connector }) => connector === previous.connector,
      );
      if (next === undefined || settings.directory(next) === directory)
        continue;
      await using wiring = await this.connector(previous.connector).connections(
        directory,
        previous,
        signal,
      );
      await new Pipeline({
        connections: wiring.connections,
        history: new PostgresSyncHistory({ url: this.#warehouse }),
        clock: globalThis,
        // A clear runs no pass, so it takes no permit.
        admission: new SemaphoreSlim(1),
      }).clear();
    }
    settings.select(selections, { facts });
    await using store = this.#flightStore();
    const flights = new SingleFlight(store);
    await removeStale(settings, flights);
  }

  // Turns connectors on with the selection each one kept, or with everything
  // when it never had one, and gives those selections. Its checkpoints resume
  // its import. It changes only the settings, so it needs no warehouse.
  enable(names: readonly string[]): readonly Selection[] {
    using settings = new Settings(this.root);
    this.#checkKnown(settings, names);
    return settings.enable(names);
  }

  // Turns connectors off: a sync or a watch importing one stops within a
  // second, and its rows, its selection and its checkpoints stay. Gives the
  // selections kept. It changes only the settings, so it needs no warehouse.
  disable(names: readonly string[]): readonly Selection[] {
    using settings = new Settings(this.root);
    this.#checkKnown(settings, names);
    return settings.disable(names);
  }

  // The app's name, or the connector's own when it is not loaded.
  title(name: string): string {
    return this.#loaded(name)?.title ?? name;
  }

  // A connector with a saved selection is known also when it is not loaded,
  // so a user connector whose folder is gone can be turned off.
  #checkKnown(settings: Settings, names: readonly string[]): void {
    const { enabled, disabled } = settings.saved();
    const known = new Set([
      ...this.names,
      ...[...enabled, ...disabled].map(({ connector }) => connector),
    ]);
    const unknown = names.filter((name) => !known.has(name));
    if (unknown.length > 0)
      throw new Error(
        `Unknown connector ${unknown.join(', ')}. The connectors are ${[...known].join(', ')}.`,
      );
  }

  // Where every setup and sync of these imports meets the others: a pass of
  // an import runs in one of them at a time, and the rest wait for its lines.
  #flightStore(): SocketStore<readonly SyncLine[]> {
    return new SocketStore(this.root, {
      codec: {
        encode: (lines) => JSON.stringify(lines),
        decode: (text) => syncLines.parse(JSON.parse(text)),
      },
      clock: globalThis,
    });
  }

  // One pass of each enabled connector, or only of those named, shown through
  // the observer, once the imports that a new selection replaced are removed.
  // A sync that finds another sync running an import's pass waits for that
  // pass and shows it instead of running its own; one that finds a sync watch
  // keeping an import current leaves it to the watch. Once signal aborts, as
  // Ctrl-C or SIGTERM abort it, each pass it runs stops and is recorded as
  // cancelled, each wait for another sync's pass ends, and the sync rejects
  // with the signal's reason: what it committed stays and its checkpoints
  // resume it. Gives whether every import loaded: false for a pass that did not
  // load completely, or one it waited for whose sync stopped first, but not for
  // a connector turned off meanwhile. An error no pass recorded, as when an
  // import's sync history cannot install itself, fails only its connector: the
  // others finish and show their passes, then the sync rejects with it.
  async sync(
    only: readonly string[] | undefined,
    observer: SyncObserver,
    signal: AbortSignal,
  ): Promise<boolean> {
    const errors: unknown[] = [];
    const loaded = await this.#each(only, observer, signal, async (run) => {
      const { settings, flights, connector, selection, show } = run;
      const directory = settings.directory(selection);
      // What this sync shows of its own pass, for the syncs that wait on it.
      const lines: SyncLine[] = [];
      const own = (line: SyncLine) => {
        lines.push(line);
        show(line);
      };
      // The stop ends the wait for another sync's pass at once. A pass this
      // sync leads stops itself, and the wait for it ends with it, so its
      // cleanup runs before the sync's.
      const waiting = new AbortController();
      using joins = new DisposableStack();
      try {
        const { value, joined } = await flights.run(
          directory,
          async (lease) => {
            await using owner = await owners(settings, directory).campaign();
            if (owner === undefined) {
              own({ connector: connector.name, status: 'watched' });
              return lines;
            }
            using observed = new SyncPasses(connector, {
              progress: (...args) => observer.progress(...args),
              passed: (_, summary) => own(summary),
              cleared: (...args) => observer.cleared(...args),
            });
            const outcome = await observed.run(() =>
              connector.import(
                settings,
                selection,
                AbortSignal.any([lease.signal, signal]),
              ),
            );
            if (outcome.status === 'unconnected')
              own(failed(connector, outcome.error, 0));
            else if (outcome.status === 'removed')
              own({ connector: connector.name, status: 'removed' });
            return lines;
          },
          {
            onJoin: () => {
              observer.joined(connector);
              joins.use(
                addAbortListener(signal, () => waiting.abort(signal.reason)),
              );
            },
            signal: waiting.signal,
          },
        );
        if (joined) for (const line of value) show(line);
      } catch (error) {
        // A sync whose process stopped fails its pass with the stop's
        // AbortError.
        if (
          error instanceof FlightInterruptedError ||
          (error instanceof FlightFailedError &&
            error.failure.name === 'AbortError')
        )
          show({ connector: connector.name, status: 'interrupted' });
        else if (error instanceof FlightFailedError)
          show(failed(connector, error.failure.message, 0));
        else errors.push(error);
      }
    });
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1)
      throw new AggregateError(
        errors,
        errors
          .map((error) =>
            Error.isError(error) ? error.message : String(error),
          )
          .join('\n'),
      );
    return loaded;
  }

  // Keeps each enabled connector's import current, or only those named: a pass
  // at once, then one for each change its source reports, until signal aborts,
  // as Ctrl-C or SIGTERM abort it, or until an EscalatedFailure of elt ends it
  // (a newer revision of the Vision pool started) or the helper that reports
  // the Mac's power state exits. Then each import's watch stops, its pass in
  // flight recorded as cancelled, and once every one ended it rejects with the
  // signal's reason, or with the failure, and the command exits 1.
  // Imports are watched only in a full wake: a dark wake or a sleep stops each
  // import's watch, its pass in flight recorded as cancelled, and the next full
  // wake watches it again, from a first pass. Each second it reads the
  // enabled connectors and starts a watch for each import it does not watch
  // yet; with none enabled it waits for one. One process owns an import at a
  // time: a watch that finds another owner, a sync running a pass or another
  // watch, waits and owns the import once that one ends or dies. An import's
  // watch ends on its own once its connector is turned off or narrowed, and
  // turning it on again starts a new one; or once its source's change
  // signals cannot be declared or break the contract. Any other failure, as
  // when an import's sync history cannot install itself, ends only that
  // import's watch: it shows the failure, status names it, the other imports
  // stay current, and the next start of the process watches it again. The watch
  // never applies the warehouse's declaration; the commands that deploy do.
  async watch(
    only: readonly string[] | undefined,
    observer: WatchObserver,
    signal: AbortSignal,
  ): Promise<void> {
    using settings = new Settings(this.root);
    for (const name of only ?? [])
      if (!settings.enabled().some(({ connector }) => connector === name))
        throw new Error(notEnabled(name));
    await this.#parsing.prepare();
    {
      await using store = this.#flightStore();
      const flights = new SingleFlight(store);
      await removeStale(settings, flights);
    }
    using _ = interruptible(observer, signal);
    const watched = new Set<string>();
    // An EscalatedFailure of an import's watch, or the exit of the power
    // helper: the whole watch ends with it.
    const broken = new AbortController();
    const ended = AbortSignal.any([broken.signal, signal]);
    // The steps of its stop (#9491).
    using stopping = new DisposableStack();
    stopping.use(
      addAbortListener(ended, () => {
        if (broken.signal.aborted) stopBegan(ended.reason);
        else stopStep('the watch stops its imports');
      }),
    );
    stopping.defer(() => stopStep('the power helper closed'));
    const watches: Promise<void>[] = [];
    await using power = await this.#power.start();
    power.on('error', (error) => broken.abort(error));
    using wakes = new FullWakes(power);
    let idle = false;
    observer.start();
    while (!ended.aborted) {
      const wanted = settings
        .enabled()
        .filter(({ connector }) => only?.includes(connector) ?? true);
      if (wanted.length === 0 && !idle) observer.unselected();
      idle = wanted.length === 0;
      for (const selection of wanted) {
        const directory = settings.directory(selection);
        if (watched.has(directory)) continue;
        watched.add(directory);
        const connector = this.#loaded(selection.connector);
        // An enabled connector that is not loaded cannot be watched; status
        // says so, and the others are still watched.
        if (connector === undefined)
          settings.saveConnectionFailure(
            selection,
            unloaded(selection.connector),
          );
        else {
          const show = shown(observer, connector);
          watches.push(
            keepCurrent(
              { settings, connector, selection, show },
              observer,
              wakes,
              ended,
            ).then(
              (removed) => {
                if (removed) {
                  stopStep(`${connector.title}'s watch ended: removed`);
                  watched.delete(directory);
                } else stopStep(`${connector.title}'s watch ended: returned`);
              },
              (error: unknown) => {
                if (error === ended.reason)
                  stopStep(`${connector.title}'s watch ended: stopped`);
                else
                  stopStep(
                    `${connector.title}'s watch ended: failed, ${describe(error)}`,
                  );
                if (error instanceof EscalatedFailure) broken.abort(error);
                else if (error !== ended.reason)
                  show(failed(connector, error, 0));
              },
            ),
          );
        }
      }
      // The wait ends early only when the watch ends.
      await sleep(followMs, undefined, { signal: ended }).catch(
        (error: unknown) => {
          if (!ended.aborted) throw error;
        },
      );
    }
    // The settings, the power helper and the full wakes outlive every
    // import's watch.
    await Promise.all(watches);
    stopStep("every import's watch ended");
    throw ended.reason;
  }

  // Keeps every enabled connector current with no terminal, as watch does:
  // from now on, from each login on, and again whenever that watch dies.
  async startWatch(): Promise<BackgroundWatch> {
    await this.#declare();
    await this.#background.start();
    return this.#background;
  }

  async restartWatch(): Promise<void> {
    await this.#declare();
    await this.#background.restart();
  }

  async stopWatch(): Promise<void> {
    await this.#background.stop();
  }

  // The destination only checks the warehouse's objects; the host applies
  // them before the first pass and again after each upgrade (elt-postgresql
  // ADR 0014). So the commands that deploy apply them, as a migration runs
  // before the new code: setup, sync, and sync watch start and restart.
  // install-app stops the watch before it replaces the app, and runs sync
  // watch start after it when the watch ran before. The sync history and the
  // checkpoints are progress, so a changed declaration keeps the rows. Then
  // agent_reader, the role agents read marts as, may read the warehouse as of
  // a position.
  async #declare(): Promise<void> {
    await using sql = postgres(this.#warehouse, { max: 1, onnotice: () => {} });
    await warehouseDeclaration.apply(postgresSession(sql), { rows: 'keep' });
    await grantReading(postgresSession(sql), 'agent_reader');
  }

  // Removes the imports that a new selection replaced; then each enabled
  // connector, or each one named, run side by side and shown through the
  // observer, which hears when signal aborts. Gives whether every import loaded.
  // Once signal aborts, it rejects with its reason after every import ended.
  async #each(
    only: readonly string[] | undefined,
    observer: SyncObserver,
    signal: AbortSignal,
    each: (run: ImportRun) => Promise<void>,
  ): Promise<boolean> {
    using settings = new Settings(this.root);
    const selections = settings.enabled();
    if (selections.length === 0)
      throw new Error('No connector is enabled; run: setup');
    await this.#declare();
    // Syncs and watches read the files they store.
    await this.#parsing.prepare();
    await using store = this.#flightStore();
    const flights = new SingleFlight(store);
    await removeStale(settings, flights);
    const imports = [];
    // An enabled connector that is not loaded cannot sync; status says so,
    // and the others still sync.
    let unsynced = false;
    for (const name of only ?? selections.map(({ connector }) => connector)) {
      const selection = selections.find(({ connector }) => connector === name);
      if (selection === undefined) throw new Error(notEnabled(name));
      const connector = this.#loaded(name);
      if (connector === undefined) {
        settings.saveConnectionFailure(selection, unloaded(name));
        unsynced = true;
      } else imports.push({ connector, selection });
    }
    using _ = interruptible(observer, signal);
    const passes: PassSummary[] = [];
    const show = (connector: Connector) => (line: SyncLine) => {
      if (line.status === 'interrupted') unsynced = true;
      else if (line.status !== 'removed' && line.status !== 'watched')
        passes.push(line);
      shown(observer, connector)(line);
    };
    // A stop during the start, which takes no signal, starts no pass.
    signal.throwIfAborted();
    observer.start();
    await Promise.all(
      imports.map(({ connector, selection }) =>
        each({
          settings,
          flights,
          connector,
          selection,
          show: show(connector),
        }),
      ),
    );
    signal.throwIfAborted();
    observer.finish();
    return (
      !unsynced &&
      passes.every(({ status }) => ['succeeded', 'cancelled'].includes(status))
    );
  }

  // Every connector, enabled ones first: disabled connectors have no sync
  // state, only the selection they kept, if any; enabled ones show their
  // connection failure, each stream whose latest attempt failed, or else their
  // import's latest pass, none of them one that was stopped. Whatever failed,
  // the history still says what loaded before, and when.
  async status(): Promise<ConnectorStatus[]> {
    using settings = new Settings(this.root);
    const { enabled, disabled } = settings.saved();
    const recorded = await recordedPasses(this.#warehouse);
    const statuses: ConnectorStatus[] = enabled.map((selection) => {
      const connector = this.#loaded(selection.connector);
      const { pass, lastSucceededAt, currentAsOf, streams } = recorded.get(
        selection.connector,
      ) ?? {
        pass: null,
        lastSucceededAt: null,
        currentAsOf: null,
        streams: [],
      };
      const base = {
        ...this.#described(selection),
        enabled: true,
        lastSuccessAt: lastSucceededAt,
        currentAsOf,
        streams: streams.map(
          ({ stream, state, lastSucceededAt, currentAsOf }) => ({
            stream,
            state: shownState(state),
            lastSuccessAt: lastSucceededAt,
            currentAsOf,
          }),
        ),
      };
      if (connector === undefined)
        return {
          ...base,
          state: 'failed' as const,
          completedAt: null,
          error: unloaded(selection.connector),
        };
      const failure = settings.connectionFailure(selection);
      if (failure !== undefined)
        return {
          ...base,
          state: 'failed' as const,
          completedAt: failure.failedAt,
          error: failure.error,
        };
      // A pass reads only the streams whose change signal changed, so a
      // stream's latest attempt can be older than the latest pass. It can also
      // have failed in a pass that was stopped while it read other streams.
      const failures = streams.filter((stream) => stream.error !== null);
      let state = pass === null ? 'never' : shownState(pass.state);
      if (failures.length > 0) {
        const everyStreamFailed =
          failures.length === streams.length &&
          failures.every((stream) => stream.state === 'failed');
        state = everyStreamFailed ? 'failed' : 'partial';
      }
      return {
        ...base,
        state,
        completedAt: pass?.completedAt ?? null,
        error:
          failures.length === 0
            ? (pass?.error ?? null)
            : streamFailures(failures),
      };
    });
    const off = {
      enabled: false,
      state: null,
      completedAt: null,
      lastSuccessAt: null,
      currentAsOf: null,
      error: null,
      streams: [],
    };
    const saved = new Set(
      [...enabled, ...disabled].map(({ connector }) => connector),
    );
    return [
      ...statuses,
      ...disabled.map((selection) => ({
        ...this.#described(selection),
        ...off,
      })),
      ...this.connectors
        .filter(({ name }) => !saved.has(name))
        .map(({ name, title }) => ({
          connector: name,
          title,
          selection: null,
          scope: null,
          includeAttachments: null,
          ...off,
        })),
    ];
  }

  // A saved selection as status shows it, on or off.
  #described({ connector: name, scope, includeAttachments }: Selection) {
    const connector = this.#loaded(name);
    return {
      connector: name,
      title: this.title(name),
      // A connector that is not loaded cannot describe the saved scope.
      selection:
        connector === undefined
          ? 'its saved selection'
          : connector.describe(scope),
      scope,
      includeAttachments,
    };
  }
}

// Each distinct error of the streams whose latest attempt failed, once, with
// the streams that failed with it, as elt's describeFailures names a pass's
// copies: a store that refuses five streams gives its remedy once.
function streamFailures(
  failures: readonly { readonly stream: string; readonly error: string }[],
): string {
  const failed = new Map<string, string[]>();
  for (const { stream, error } of failures)
    failed.getOrInsertComputed(error, () => []).push(stream);
  return Array.from(
    failed,
    ([error, streams]) => `${streams.join(', ')}: ${error}`,
  ).join('; ');
}

function shownState(state: PassState): ShownState {
  return state === 'cancelled' ? 'never' : state;
}

// pass: null when each pass was stopped. The times are those of every
// connection, also of one whose passes were all stopped: a connector is only
// as current as its least current connection.
type Recorded = {
  readonly pass: PassStatus | null;
  readonly lastSucceededAt: string | null;
  readonly currentAsOf: string | null;
  readonly streams: readonly StreamPassStatus[];
};

// Each connector's latest pass and each of its streams' latest outcome, with
// the errors of its failures in that attempt, from the sync history views of
// the warehouse, read in one snapshot. The latest is the newest one that was
// not cancelled, and the cancelled one only when there is no other. A
// connection is named `<connector>:<source identity>`, so the part before the
// colon tells whose it is, and the latest passes of a connector's connections
// read as one. The queries and their mapping are those of elt-postgresql's
// readPassStatus (src/postgres-passes.ts), which reads every connection of a
// database as one pass, and the newest attempt also when it was cancelled.
async function recordedPasses(url: string): Promise<Map<string, Recorded>> {
  await using sql = postgres(url, { max: 1, onnotice: () => {} });
  return await sql.begin(
    'ISOLATION LEVEL REPEATABLE READ READ ONLY',
    async (tx) => {
      // sync_attempts says running of an attempt whose session ended, and
      // extraction_coverage says that it failed, and why. Such an attempt is
      // older than a cancelled one when the server noticed the loss of its
      // session only after the next pass began.
      const passes = await tx<Record<string, unknown>[]>`
      SELECT split_part(s.connector, ':', 1) AS name, latest.status,
        latest.started_at, latest.completed_at, latest.error,
        latest.failure_type, s.last_successful_sync_at, s.current_as_of
      FROM marts.sync_status s CROSS JOIN LATERAL (
        (SELECT 1 AS choice, COALESCE(ended.status, a.status) AS status,
            a.started_at, COALESCE(ended.completed_at, a.completed_at) AS completed_at,
            COALESCE(ended.error, a.error) AS error,
            COALESCE(ended.failure_type, a.failure_type) AS failure_type
          FROM marts.sync_attempts a LEFT JOIN LATERAL (
            SELECT c.status, c.completed_at, c.failures->0->>'error' AS error,
              c.failures->0->>'failure_type' AS failure_type
            FROM marts.extraction_coverage c
            WHERE a.status = 'running' AND c.attempt_id = a.attempt_id
              AND c.status = 'failed'
            LIMIT 1
          ) ended ON true
          WHERE s.status = 'cancelled' AND a.connector = s.connector
            AND a.status <> 'cancelled'
          ORDER BY a.attempt_id DESC LIMIT 1)
        UNION ALL
        SELECT 2, s.status, s.started_at, s.completed_at, s.error, s.failure_type
        ORDER BY choice LIMIT 1
      ) latest`;
      const streams = await tx<Record<string, unknown>[]>`
      SELECT split_part(s.connector, ':', 1) AS name, s.stream, c.status,
        s.last_successful_sync_at, s.current_as_of,
        (SELECT string_agg(f.value->>'error', E'\n' ORDER BY f.ordinality)
          FROM jsonb_array_elements(c.failures) WITH ORDINALITY f) AS error
      FROM marts.stream_status s
      JOIN marts.extraction_coverage c ON c.stream = s.stream
        AND c.attempt_id = COALESCE(
          CASE WHEN s.status = 'cancelled' THEN (
            SELECT o.attempt_id FROM marts.extraction_coverage o
            WHERE o.connector = s.connector AND o.stream = s.stream
              AND o.status <> 'cancelled'
            ORDER BY o.attempt_id DESC LIMIT 1
          ) END, s.latest_attempt_id)
      ORDER BY s.stream COLLATE "C"`;
      const recorded = new Map<string, Recorded>();
      for (const [name, rows] of Map.groupBy(passes, (row) =>
        String(row.name),
      )) {
        const latest = rows.map((row) =>
          recordedPassStatus({
            status: row.status,
            startedAt: instant(row.started_at),
            completedAt: optionalInstant(row.completed_at),
            error: row.error,
            failureType: row.failure_type,
            lastSucceededAt: optionalInstant(row.last_successful_sync_at),
            currentAsOf: optionalInstant(row.current_as_of),
          }),
        );
        const every = combined(latest);
        recorded.set(name, {
          pass: combined(latest.filter(({ state }) => state !== 'cancelled')),
          lastSucceededAt: every?.lastSucceededAt ?? null,
          currentAsOf: every?.currentAsOf ?? null,
          streams: streams
            .filter((row) => row.name === name)
            .map((row) =>
              recordedStreamStatus({
                stream: row.stream,
                status: row.status,
                error: row.error,
                lastSucceededAt: optionalInstant(row.last_successful_sync_at),
                currentAsOf: optionalInstant(row.current_as_of),
              }),
            ),
        });
      }
      return recorded;
    },
  );
}

function combined(passes: readonly PassStatus[]): PassStatus | null {
  const [first, ...others] = passes;
  return first === undefined ? null : combinedPass([first, ...others]);
}

function instant(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  throw new TypeError(`A sync history view gave ${String(value)} for a time`);
}

function optionalInstant(value: unknown): string | null {
  return value === null ? null : instant(value);
}

// Shows the interruption of a sync or a watch once signal aborts, until
// disposed. In a terminal clack's spinner reads Ctrl-C itself and exits with
// 0 (@clack/core dist/index.mjs:150-151), so no SIGINT reaches the signal. No
// finished sync or watch exits with 0 while this listens, so that exit dies by
// SIGINT instead, as a shell's `sync && next` must not run next.
function interruptible(
  observer: SyncObserver,
  signal: AbortSignal,
): Disposable {
  const listening = new DisposableStack();
  listening.use(
    addAbortListener(signal, () => {
      observer.interrupted();
    }),
  );
  const cancelled = (code: number) => {
    if (code !== 0) return;
    observer.interrupted();
    process.removeAllListeners('SIGINT');
    process.kill(process.pid, 'SIGINT');
  };
  process.on('exit', cancelled);
  listening.defer(() => {
    process.off('exit', cancelled);
  });
  return listening;
}

// Shows one line of an import through the observer: a pass, or an import
// that was not loaded.
function shown(observer: SyncObserver, connector: Connector) {
  return (line: SyncLine) => {
    if (
      line.status === 'removed' ||
      line.status === 'interrupted' ||
      line.status === 'watched'
    )
      observer.skipped(connector, line.status);
    else observer.passed(connector, line);
  };
}

// Owns the import once no other process does, then watches it in each full
// wake until the watch ends on its own, and says whether its connector was
// turned off or given another selection. An import that a new selection
// replaced is removed while the watch still owns it; the import of a connector
// that was turned off stays. Once signal aborts, the wait or the watch stops,
// and it rejects with the signal's reason.
async function keepCurrent(
  run: Omit<ImportRun, 'flights'>,
  observer: WatchObserver,
  wakes: FullWakes,
  signal: AbortSignal,
): Promise<boolean> {
  const { settings, connector, selection, show } = run;
  const directory = settings.directory(selection);
  const election = owners(settings, directory);
  // Every owner stops once its connector is removed, so a watch that waits
  // always gets the import, and then hears of the removal itself.
  let owner = await election.campaign({ signal });
  if (owner === undefined) observer.waiting(connector);
  while (owner === undefined)
    owner = await election.campaign({
      timeout: Number.POSITIVE_INFINITY,
      signal,
    });
  // Held until the watch ends; the kernel frees it if the process dies.
  await using _ = owner;
  using observed = new WatchPasses(connector, {
    progress: (...args) => observer.progress(...args),
    passed: (_, summary) => show(summary),
    cleared: (...args) => observer.cleared(...args),
  });
  const outcome = await wakes.keep(
    (wake) => observed.run(() => connector.watch(settings, selection, wake)),
    signal,
  );
  if (outcome.status === 'unconnected')
    show(failed(connector, outcome.error, 0));
  else if (outcome.status === 'removed')
    show({ connector: connector.name, status: 'removed' });
  else observer.stopped(connector);
  if (settings.staleImports().includes(directory))
    rmSync(directory, { recursive: true, force: true });
  return outcome.status === 'removed';
}

// Why a connector named to a sync or a watch does not run, and what to do.
function notEnabled(name: string): string {
  return `${name} is not enabled; run: enable ${name}`;
}

// Why an enabled connector cannot be used, and what to do about it.
function unloaded(name: string): string {
  return `No connector named ${name} is loaded: fix or restore its folder in ${userConnectors}, approve it with approve <folder> when the app runs it, or turn it off with disable ${name}.`;
}

// Who owns an import: the process holding its claim, a sync for one pass or a
// sync watch until it stops. The claim sits at the store's root, beside the
// settings, so the removal of an import's folder never deletes a claim a
// waiting watch holds open.
function owners(settings: Settings, directory: string): SqliteElection {
  const name = relative(settings.root, directory).replaceAll(sep, '.');
  return new SqliteElection({
    directory: settings.root,
    claimFile: `${name}.owner.lock`,
    epochFile: `${name}.owner.epoch`,
    clock: globalThis,
  });
}

// Removes each import that a new selection replaced, unless a sync runs its
// pass now or a sync watch still owns it: joining that pass's flight gives up
// the wait at once, a watch hears of the removal within a second, and the next
// setup or sync removes it. While a removal runs, a sync of the import waits.
async function removeStale(
  settings: Settings,
  flights: SingleFlight<readonly SyncLine[]>,
): Promise<void> {
  for (const directory of settings.staleImports()) {
    const joined = new AbortController();
    await flights
      .run(
        directory,
        async () => {
          await using owner = await owners(settings, directory).campaign();
          if (owner !== undefined)
            rmSync(directory, { recursive: true, force: true });
          return [];
        },
        { onJoin: () => joined.abort(), signal: joined.signal },
      )
      .catch((error: unknown) => {
        if (!joined.signal.aborted) throw error;
      });
  }
}
