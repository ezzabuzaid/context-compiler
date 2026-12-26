import { addAbortListener } from 'node:events';
import { rmSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

import { Cond, SemaphoreSlim, type WallClock } from '@zukhruf/async';
import { type CampaignOptions, SqliteElection } from '@zukhruf/election';
import type { PowerHelper } from '@zukhruf/powerd';
import { SingleFlight } from '@zukhruf/single-flight';
import {
  FlightFailedError,
  FlightInterruptedError,
  SocketStore,
} from '@zukhruf/single-flight/socket';

import { EscalatedFailure, Pipeline } from '@eltjs/elt';
import { PostgresSyncHistory } from '@eltjs/elt-postgresql';
import type { ChoiceOptions, Connector } from '@workspace/connector/connector';
import {
  type SavedSelections,
  type Selection,
  Settings,
  selectionProblems,
} from '@workspace/settings';

import { followProblems } from './alerts.ts';
import type { BackgroundWatch } from './background-watch.ts';
import { alertsFact } from './facts/alerts.ts';
import { BackgroundFact } from './facts/background.ts';
import type { Fact } from './facts/fact.ts';
import { FullWakes } from './full-wakes.ts';
import type { Configured, Status } from './lines/connectors.ts';
import type { StatusLine } from './lines/status-line.ts';
import type { Parsing } from './parsing.ts';
import { keepCause } from './pass-causes.ts';
import { statusLines } from './status-feed.ts';
import { lacksGoogleSignIn, refused } from './status/cause.ts';
import { type Enabled, readPassEnd, readStatus } from './status/status.ts';
import { describe, stopBegan, stopStep } from './stop-timeline.ts';
import {
  type PassReport,
  type PassSummary,
  type Skip,
  type SyncEnd,
  type SyncLine,
  SyncPasses,
  WatchPasses,
  failed,
  syncLines,
} from './sync.ts';
import type { Warehouse } from './warehouse.ts';

// Shows a run of the imports from its start to its finish or interruption,
// each pass in between, each import whose pass another sync runs, which this
// one waits for, and each import it did not finish, with why.
type RunObserver<End extends PassSummary> = PassReport<End> & {
  start(): void;
  joined(connector: Connector): void;
  skipped(
    connector: Pick<Connector, 'name' | 'title'>,
    why: Skip['status'],
  ): void;
  finish(): void;
  interrupted(): void;
};

export type SyncObserver = RunObserver<SyncEnd>;

// Shows a watch as a sync, and also each import it waits to own while another
// process does, each import whose watch stopped on its own, and each time it
// has nothing to watch until a connector is turned on.
export type WatchObserver = RunObserver<PassSummary> & {
  waiting(connector: Connector): void;
  stopped(connector: Connector): void;
  unselected(): void;
};

// One enabled connector's import, as a sync or a watch runs it, and where it
// shows each line.
type ImportRun<Line> = {
  readonly settings: Settings;
  readonly connector: Connector;
  readonly selection: Selection;
  readonly show: (line: Line) => void;
};

type SyncRun = ImportRun<SyncLine> & {
  readonly flights: SingleFlight<readonly SyncLine[]>;
};

// An import that a watch keeps current.
type WatchedImport = {
  readonly connector: string;
  // Stops it, for the watch to start it again.
  readonly again: AbortController;
};

// The CLI's imports: the mediator every command goes through. It knows the
// connectors and keeps their selections in settings.sqlite in the chosen
// directory, with each selection's folder for the locks of its import, and
// every import loads into the one warehouse, which keeps their rows, files,
// checkpoints and sync history. Everything there can be rebuilt by syncing
// again.
export class Imports {
  readonly root: string;
  #connectors: readonly Connector[];
  // The names of those loaded since the settings last heard of a load.
  #arrived: readonly string[];
  readonly #load: () => Promise<readonly Connector[]>;
  readonly #warehouse: Warehouse;
  readonly #parsing: Parsing;
  readonly #background: BackgroundWatch;
  readonly #power: PowerHelper;
  readonly #clock: WallClock;

  // connectors: those the host loaded at its start. load: loads them again,
  // with each one the user added or approved since.
  constructor(
    connectors: readonly Connector[],
    load: () => Promise<readonly Connector[]>,
    directory: string,
    warehouse: Warehouse,
    parsing: Parsing,
    background: BackgroundWatch,
    power: PowerHelper,
    clock: WallClock,
  ) {
    this.#connectors = connectors;
    this.#arrived = connectors.map(({ name }) => name);
    this.#load = load;
    this.root = resolve(directory);
    this.#warehouse = warehouse;
    this.#parsing = parsing;
    this.#background = background;
    this.#power = power;
    this.#clock = clock;
  }

  get connectors(): readonly Connector[] {
    return this.#connectors;
  }

  get names(): string[] {
    return this.connectors.map(({ name }) => name);
  }

  // A connector with a saved selection is known also when it is not loaded, so
  // a user connector whose folder is gone can be turned off, and its sync says
  // why it does not load.
  get known(): readonly string[] {
    const { enabled, disabled } = this.saved();
    return [
      ...new Set([
        ...this.names,
        ...[...enabled, ...disabled].map(({ connector }) => connector),
      ]),
    ];
  }

  connector(name: string): Connector {
    const connector = this.#loaded(name);
    if (connector === undefined) throw new Error(`Unknown connector ${name}`);
    return connector;
  }

  #loaded(name: string): Connector | undefined {
    return this.connectors.find((candidate) => candidate.name === name);
  }

  // Loads the connectors again when one of these is not loaded. A load that
  // fails as a whole, as when the approvals cannot be read, is a warning and
  // leaves the connectors as they are, so the imports that run go on.
  async #loadMissing(
    wanted: readonly Pick<Selection, 'connector'>[],
  ): Promise<void> {
    if (wanted.every(({ connector }) => this.#loaded(connector) !== undefined))
      return;
    try {
      const before = new Set(this.names);
      this.#connectors = await this.#load();
      this.#arrived = [
        ...this.#arrived,
        ...this.names.filter((name) => !before.has(name)),
      ];
    } catch (error) {
      process.emitWarning('The connectors could not be loaded again', {
        type: 'ConnectorLoadWarning',
        code: 'CONTEXT_COMPILER_CONNECTOR_LOAD',
        detail: Error.isError(error) ? error.message : String(error),
      });
    }
  }

  // Tells the settings once of each connector that this process loaded, so one
  // whose folder came back counts as missed no more. A connector that it holds
  // from an earlier load says nothing: its folder can be gone since, and other
  // processes then miss it.
  #tellLoaded(settings: Settings): void {
    if (this.#arrived.length === 0) return;
    settings.unloaded.forget(this.#arrived);
    this.#arrived = [];
  }

  // Saves for every host that nothing imports a connector which this process
  // cannot load, once it owns the import: another process that owns it loaded
  // the connector and imports it now.
  async #saveMiss(
    settings: Settings,
    selection: Selection,
    wait?: CampaignOptions,
  ): Promise<void> {
    const { connector } = selection;
    if (settings.unimported.since(connector) !== undefined) return;
    await using owner = await owners(
      settings,
      settings.directory(selection),
      this.#clock,
    ).campaign(wait);
    if (owner !== undefined && this.#loaded(connector) === undefined)
      settings.unimported.missed(connector);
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
    await this.#warehouse.declare();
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
        history: new PostgresSyncHistory({ url: this.#warehouse.url }),
        clock: this.#clock,
        // A clear runs no pass, so it takes no permit.
        admission: new SemaphoreSlim(1),
      }).clear();
    }
    settings.select(selections, { facts });
    await using store = this.#flightStore();
    const flights = new SingleFlight(store);
    await removeStale(settings, flights, this.#clock);
  }

  // Turns connectors on with the selection each one kept, or with everything
  // when it never had one, and gives those selections. Its checkpoints resume
  // its import. It changes only the settings, so it needs no warehouse.
  enable(names: readonly string[]): readonly Selection[] {
    this.#checkKnown(names);
    using settings = new Settings(this.root);
    return settings.enable(names);
  }

  // Turns connectors off: a sync or a watch importing one hears it and stops,
  // and its rows, its selection and its checkpoints stay. Gives the selections
  // kept. It changes only the settings, so it needs no warehouse.
  disable(names: readonly string[]): readonly Selection[] {
    this.#checkKnown(names);
    using settings = new Settings(this.root);
    return settings.disable(names);
  }

  // The app's name, or the connector's own when it is not loaded.
  title(name: string): string {
    return this.#loaded(name)?.title ?? name;
  }

  #checkKnown(names: readonly string[]): void {
    const { known } = this;
    const unknown = names.filter((name) => !known.includes(name));
    if (unknown.length > 0)
      throw new Error(
        `Unknown connector ${unknown.join(', ')}. The connectors are ${known.join(', ')}.`,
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
      clock: this.#clock,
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
  // load completely, one that another run superseded, one it waited for whose
  // sync stopped first, or a connector that is not loaded, but not for a
  // connector turned off meanwhile. An error no pass recorded, as when an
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
            const stopped = AbortSignal.any([lease.signal, signal]);
            await using owner = await owners(
              settings,
              directory,
              this.#clock,
            ).campaign();
            if (owner === undefined) {
              own({ connector: connector.name, status: 'watched' });
              return lines;
            }
            settings.unimported.importing(connector.name);
            using observed = new SyncPasses(
              settings,
              connector,
              {
                progress: (...args) => observer.progress(...args),
                passed: (_, summary) => own(summary),
                cleared: (...args) => observer.cleared(...args),
              },
              this.#clock,
              (newest) => readPassEnd(this.#warehouse.url, newest, stopped),
              stopped,
            );
            const outcome = await observed.run(() =>
              connector.import(settings, selection, stopped),
            );
            if (outcome.status === 'unconnected') {
              keepCause(settings, connector, outcome.error);
              own(failed(connector, outcome.error));
            } else if (outcome.status === 'removed')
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
            error.cause.name === 'AbortError')
        )
          show({ connector: connector.name, status: 'interrupted' });
        else if (error instanceof FlightFailedError)
          show(failed(connector, error.cause.message));
        else {
          // No history recorded this error, such as the history's own, or it
          // came before the pass, so status says that the connector failed with
          // it whatever its passes loaded. A stop is no failure.
          if (!signal.aborted) {
            keepCause(settings, connector, error);
            show(failed(connector, error));
          }
          errors.push(error);
        }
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
  // wake watches it again, from a first pass. At each change of the settings
  // it reads the enabled connectors, loads the connectors again when one of
  // them is not loaded, and starts a watch for each import it does not watch
  // yet; with none enabled it waits for one. Once the user signs in to Google,
  // it starts again each import that lacked the sign-in. One process owns an import at a
  // time: a watch that finds another owner, a sync running a pass or another
  // watch, waits and owns the import once that one ends or dies. An import's
  // watch ends on its own once its connector is turned off or narrowed, and
  // turning it on again starts a new one; or once its source's change signals
  // cannot be declared or break the contract. Any other failure, as when an
  // import's sync history cannot install itself, ends only that import's watch:
  // it shows the failure, status names it, the other imports stay current, and
  // the next start of the process watches it again. The watch never applies the
  // warehouse's declaration; the commands that deploy do.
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
      await removeStale(settings, flights, this.#clock);
    }
    using _ = interruptible(observer, signal);
    const watched = new Map<string, WatchedImport>();
    // An EscalatedFailure of an import's watch, the exit of the power helper,
    // or a failure of the settings: the whole watch ends with it.
    const broken = new AbortController();
    const ended = AbortSignal.any([broken.signal, signal]);
    // The steps of its stop (#9491).
    using stopping = new DisposableStack();
    stopping.use(
      addAbortListener(ended, () => {
        if (broken.signal.aborted) stopBegan(ended.reason, this.#clock);
        else stopStep('the watch stops its imports', this.#clock);
      }),
    );
    stopping.defer(() => stopStep('the power helper closed', this.#clock));
    const watches: Promise<void>[] = [];
    // The imports of connectors that are not loaded, while the save of that
    // waits for another process to give the import up.
    const missed = new Set<string>();
    // The settings or the sign-in to Google changed, or an import can be watched
    // again.
    const changed = new Cond();
    let setupChanged = true;
    let signedIn = false;
    // The imports that ran already when the user signed in to Google: a pass of
    // one can still end without the sign-in, and then it is started again, once.
    const beforeSignIn = new Set<string>();
    await using problems = followProblems(
      settings,
      (reader) => this.status(undefined, reader),
      this.#clock,
    );
    await using hints = settings.hints(this.#clock);
    const settingsChanged = () => {
      changed.broadcast();
      problems.changed();
    };
    hints.on('missed', () => {
      setupChanged = true;
      settingsChanged();
    });
    hints.on('hint', ({ kind }) => {
      if (kind === 'settings') settingsChanged();
      if (kind === 'setup') {
        setupChanged = true;
        changed.broadcast();
      }
    });
    await hints.listen();
    await using power = await this.#power.start();
    power.on('error', (error) => broken.abort(error));
    using wakes = new FullWakes(power);
    const enabled = () =>
      settings
        .enabled()
        .filter(({ connector }) => only?.includes(connector) ?? true);
    let idle = false;
    observer.start();
    if (this.#background.runsHere) watches.push(this.#lookForWarehouse(ended));
    try {
      for (;;) {
        await this.#loadMissing(enabled());
        while (setupChanged) {
          setupChanged = false;
          const now = await this.#signedInToGoogle();
          if (now === signedIn) continue;
          signedIn = now;
          beforeSignIn.clear();
          if (signedIn)
            for (const directory of watched.keys()) beforeSignIn.add(directory);
        }
        ended.throwIfAborted();
        this.#tellLoaded(settings);
        // Read after the load and the sign-in: nothing runs from here to the
        // wait, so no change is missed.
        for (const [directory, { connector, again }] of watched) {
          if (
            !beforeSignIn.has(directory) ||
            !lacksGoogleSignIn(settings.causes.of(connector))
          )
            continue;
          beforeSignIn.delete(directory);
          again.abort(new Error('The user signed in to Google'));
        }
        const wanted = enabled();
        if (wanted.length === 0 && !idle) {
          observer.unselected();
          this.#background.idle();
        }
        idle = wanted.length === 0;
        for (const selection of wanted) {
          const directory = settings.directory(selection);
          if (watched.has(directory)) continue;
          const connector = this.#loaded(selection.connector);
          // An enabled connector that is not loaded cannot be watched; status
          // says so, and the others are still watched.
          if (connector === undefined) {
            if (missed.has(directory)) continue;
            missed.add(directory);
            watches.push(
              this.#saveMiss(settings, selection, {
                timeout: Number.POSITIVE_INFINITY,
                signal: ended,
              })
                .catch((error: unknown) => broken.abort(error))
                .finally(() => {
                  missed.delete(directory);
                }),
            );
            continue;
          }
          const again = new AbortController();
          watched.set(directory, { connector: connector.name, again });
          const toObserver = shown(observer, connector);
          const show = (line: PassSummary | Skip) => {
            toObserver(line);
            problems.changed();
            if (beforeSignIn.has(directory)) changed.broadcast();
          };
          watches.push(
            keepCurrent(
              { settings, connector, selection, show },
              observer,
              wakes,
              this.#clock,
              AbortSignal.any([ended, again.signal]),
            ).then(
              (removed) => {
                if (removed) {
                  stopStep(
                    `${connector.title}'s watch ended: removed`,
                    this.#clock,
                  );
                  watched.delete(directory);
                  changed.broadcast();
                } else
                  stopStep(
                    `${connector.title}'s watch ended: returned`,
                    this.#clock,
                  );
              },
              (error: unknown) => {
                if (error === again.signal.reason) {
                  watched.delete(directory);
                  changed.broadcast();
                  return;
                }
                if (error === ended.reason)
                  stopStep(
                    `${connector.title}'s watch ended: stopped`,
                    this.#clock,
                  );
                else
                  stopStep(
                    `${connector.title}'s watch ended: failed, ${describe(error)}`,
                    this.#clock,
                  );
                if (error instanceof EscalatedFailure) broken.abort(error);
                else if (error !== ended.reason) {
                  keepCause(settings, connector, error);
                  show(failed(connector, error));
                }
              },
            ),
          );
        }
        await changed.wait({ signal: ended });
      }
    } catch (error) {
      // The reason of the end, or a failure of the settings, which ends it.
      broken.abort(error);
    }
    // The settings, the power helper, the full wakes and the look for lasting
    // problems outlive every import's watch.
    await Promise.all(watches);
    stopStep("every import's watch ended", this.#clock);
    throw ended.reason;
  }

  // Tells the job that it is idle when the warehouse is away at its start: elt
  // then waits for the warehouse before the first pass and publishes nothing.
  // Later, a pass that the warehouse did not record tells it.
  async #lookForWarehouse(signal: AbortSignal): Promise<void> {
    try {
      const { warehouse } = await this.status([], signal);
      if (warehouse === 'unreachable') this.#background.idle();
    } catch (error) {
      if (signal.aborted) return;
      process.emitWarning('The warehouse could not be looked for', {
        type: 'WarehouseWarning',
        code: 'CONTEXT_COMPILER_WAREHOUSE',
        detail: Error.isError(error) ? error.message : String(error),
      });
    }
  }

  // Every connector has the one host of this process. A host that cannot tell,
  // as when the Google client's file cannot be read, is a warning and counts as
  // not signed in, so the imports go on and the next change of the setup asks
  // again.
  async #signedInToGoogle(): Promise<boolean> {
    try {
      for (const connector of this.connectors)
        if (await connector.signedInToGoogle()) return true;
    } catch (error) {
      process.emitWarning('The sign-in to Google could not be read', {
        type: 'GoogleSignInWarning',
        code: 'CONTEXT_COMPILER_GOOGLE_SIGN_IN',
        detail: Error.isError(error) ? error.message : String(error),
      });
    }
    return false;
  }

  // Keeps every enabled connector current with no terminal, as watch does:
  // from now on, from each login on, and again whenever that watch dies.
  async startWatch(signal: AbortSignal): Promise<BackgroundWatch> {
    await this.#warehouse.declare();
    await this.#background.start(signal);
    return this.#background;
  }

  async restartWatch(signal: AbortSignal): Promise<void> {
    await this.#warehouse.declare();
    await this.#background.restart(signal);
  }

  // signal cancels a stop only before it begins.
  async stopWatch(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    await this.#background.stop();
  }

  // Removes the imports that a new selection replaced; then each enabled
  // connector, or each one named, run side by side and shown through the
  // observer, which hears when signal aborts. Gives whether every import loaded.
  // Once signal aborts, it rejects with its reason after every import ended.
  async #each(
    only: readonly string[] | undefined,
    observer: SyncObserver,
    signal: AbortSignal,
    each: (run: SyncRun) => Promise<void>,
  ): Promise<boolean> {
    using settings = new Settings(this.root);
    this.#tellLoaded(settings);
    const selections = settings.enabled();
    if (selections.length === 0)
      throw new Error('No connector is enabled; run: setup');
    await this.#warehouse.declare();
    // Syncs and watches read the files they store.
    await this.#parsing.prepare();
    await using store = this.#flightStore();
    const flights = new SingleFlight(store);
    await removeStale(settings, flights, this.#clock);
    const imports = [];
    // The enabled connectors that are not loaded cannot sync, and the others
    // still do.
    const unloaded: Selection[] = [];
    for (const name of only ?? selections.map(({ connector }) => connector)) {
      const selection = selections.find(({ connector }) => connector === name);
      if (selection === undefined) throw new Error(notEnabled(name));
      const connector = this.#loaded(name);
      if (connector === undefined) {
        await this.#saveMiss(settings, selection);
        unloaded.push(selection);
      } else imports.push({ connector, selection });
    }
    using _ = interruptible(observer, signal);
    const ends: SyncLine['status'][] = [];
    const show =
      (connector: Pick<Connector, 'name' | 'title'>) => (line: SyncLine) => {
        ends.push(line.status);
        shown(observer, connector)(line);
      };
    // A stop during the start, which takes no signal, starts no pass.
    signal.throwIfAborted();
    observer.start();
    for (const selection of unloaded) {
      const { connector: name } = selection;
      show({ name, title: this.title(name) })(
        failed({ name }, this.#whyUnloaded(settings, selection)),
      );
    }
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
    return ends.every((status) =>
      ['succeeded', 'removed', 'watched'].includes(status),
    );
  }

  // Every connector, the ones that are on first: one that is off has no sync
  // state, only the selection it kept, if any, and whether it kept data; one
  // that is on shows its connection failure, each stream whose newest attempt
  // failed, or else its import's newest pass, none of them one that was
  // stopped. only names the connectors to read from a warehouse that can be
  // reached; from one that cannot, every connector comes as the settings know
  // it. Once signal aborts, it rejects with its reason.
  async status(
    only: readonly string[] | undefined,
    signal: AbortSignal,
  ): Promise<Status> {
    using settings = new Settings(this.root);
    this.#tellLoaded(settings);
    const saved = settings.saved();
    return await readStatus(
      this.#warehouse.url,
      saved.enabled.map((selection) => ({
        configured: this.#described(selection),
        refusal: this.#refusal(settings, selection),
        causes: settings.causes.of(selection.connector),
        phases: settings.progress.of(selection.connector),
      })),
      [
        ...saved.disabled.map((selection) => this.#described(selection)),
        ...this.#neverSetUp(saved),
      ],
      only,
      signal,
    );
  }

  // The status, then each change of it by any process of this Mac, as it
  // comes, until signal aborts; then it rejects with the signal's reason. A
  // change can name a connector that was added after this process started, so
  // one that is not loaded loads the connectors again. facts: what the host
  // knows beside the imports.
  async *follow(
    facts: readonly Fact[],
    signal: AbortSignal,
  ): AsyncGenerator<StatusLine, never> {
    using settings = new Settings(this.root);
    await using hints = settings.hints(this.#clock);
    return yield* statusLines(
      hints,
      (names) =>
        this.#loadMissing(
          names?.map((connector) => ({ connector })) ?? settings.enabled(),
        ),
      (only, reader) => this.status(only, reader),
      [new BackgroundFact(this.#background), alertsFact(settings), ...facts],
      signal,
    );
  }

  #neverSetUp({ enabled, disabled }: SavedSelections): Configured[] {
    const saved = new Set(
      [...enabled, ...disabled].map(({ connector }) => connector),
    );
    return this.connectors
      .filter(({ name }) => !saved.has(name))
      .map(({ name }) => ({
        ...this.#identity(name),
        selection: null,
        scope: null,
        includeAttachments: null,
      }));
  }

  // A connector that is not loaded is taken for the user's own: the built-in
  // ones ship with the host.
  #identity(
    name: string,
  ): Pick<Configured, 'connector' | 'title' | 'group' | 'excludes'> {
    const connector = this.#loaded(name);
    return {
      connector: name,
      title: this.title(name),
      group: connector?.group ?? 'own',
      excludes: connector?.excludes ?? [],
    };
  }

  // Why an enabled connector could not start. That nothing imports it comes
  // first, since every host shows it. A failure to connect is of a host that
  // loads the connector, so one that does not load it leaves that failure.
  #refusal(settings: Settings, selection: Selection): Enabled['refusal'] {
    const { connector } = selection;
    const unimported = settings.unimported.since(connector);
    if (unimported !== undefined)
      return { kind: 'not-imported', since: unimported };
    if (this.#loaded(connector) === undefined)
      return { kind: 'not-loaded', since: settings.unloaded.missed(connector) };
    const failure = settings.connectionFailure(selection);
    return failure && { kind: 'not-connected', ...failure };
  }

  // Why an enabled connector that is not loaded cannot sync, in the words of
  // its status.
  #whyUnloaded(settings: Settings, selection: Selection): string {
    const { connector } = selection;
    const refusal = this.#refusal(settings, selection);
    if (refusal === undefined) throw new TypeError(`${connector} is loaded`);
    return refused(connector, refusal);
  }

  // A saved selection as status shows it, on or off.
  #described({
    connector: name,
    scope,
    includeAttachments,
  }: Selection): Configured {
    const connector = this.#loaded(name);
    return {
      ...this.#identity(name),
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

// Shows the interruption of a sync or a watch once signal aborts, until
// disposed. In a terminal clack's spinner reads Ctrl-C itself and exits with
// 0 (@clack/core dist/index.mjs:150-151), so no SIGINT reaches the signal. No
// finished sync or watch exits with 0 while this listens, so that exit dies by
// SIGINT instead, as a shell's `sync && next` must not run next.
function interruptible(
  observer: Pick<SyncObserver, 'interrupted'>,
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
function shown(
  observer: Pick<WatchObserver, 'passed' | 'skipped'>,
  connector: Pick<Connector, 'name' | 'title'>,
) {
  return (line: PassSummary | Skip) => {
    if ('streams' in line) observer.passed(connector, line);
    else observer.skipped(connector, line.status);
  };
}

// Owns the import once no other process does, then watches it in each full
// wake until the watch ends on its own, and says whether its connector was
// turned off or given another selection. An import that a new selection
// replaced is removed while the watch still owns it; the import of a connector
// that was turned off stays. Once signal aborts, the wait or the watch stops,
// and it rejects with the signal's reason.
async function keepCurrent(
  run: ImportRun<PassSummary | Skip>,
  observer: WatchObserver,
  wakes: FullWakes,
  clock: WallClock,
  signal: AbortSignal,
): Promise<boolean> {
  const { settings, connector, selection, show } = run;
  const directory = settings.directory(selection);
  const election = owners(settings, directory, clock);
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
  settings.unimported.importing(connector.name);
  using observed = new WatchPasses(
    settings,
    connector,
    {
      progress: (...args) => observer.progress(...args),
      passed: (_, summary) => show(summary),
      cleared: (...args) => observer.cleared(...args),
    },
    clock,
  );
  const outcome = await wakes.keep(
    (wake) => observed.run(() => connector.watch(settings, selection, wake)),
    signal,
  );
  if (outcome.status === 'unconnected') {
    keepCause(settings, connector, outcome.error);
    show(failed(connector, outcome.error));
  } else if (outcome.status === 'removed')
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

// Who owns an import: the process holding its claim, a sync for one pass or a
// sync watch until it stops. The claim sits at the store's root, beside the
// settings, so the removal of an import's folder never deletes a claim a
// waiting watch holds open.
function owners(
  settings: Settings,
  directory: string,
  clock: WallClock,
): SqliteElection {
  const name = relative(settings.root, directory).replaceAll(sep, '.');
  return new SqliteElection({
    directory: settings.root,
    claimFile: `${name}.owner.lock`,
    epochFile: `${name}.owner.epoch`,
    clock,
  });
}

// Removes each import that a new selection replaced, unless a sync runs its
// pass now or a sync watch still owns it: joining that pass's flight gives up
// the wait at once, a watch hears of the removal, and the next setup or sync
// removes it. While a removal runs, a sync of the import waits.
async function removeStale(
  settings: Settings,
  flights: SingleFlight<readonly SyncLine[]>,
  clock: WallClock,
): Promise<void> {
  for (const directory of settings.staleImports()) {
    const joined = new AbortController();
    await flights
      .run(
        directory,
        async () => {
          await using owner = await owners(
            settings,
            directory,
            clock,
          ).campaign();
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
