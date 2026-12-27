import { addAbortListener } from 'node:events';
import { resolve } from 'node:path';

import { Cond, type WallClock } from '@zukhruf/async';
import type { CampaignOptions } from '@zukhruf/election';
import type { PowerHelper } from '@zukhruf/powerd';
import { SingleFlight } from '@zukhruf/single-flight';
import {
  FlightFailedError,
  FlightInterruptedError,
  SocketStore,
} from '@zukhruf/single-flight/socket';

import { EscalatedFailure } from '@eltjs/elt';
import { type Connector, attachmentText } from '@workspace/connector/connector';
import {
  type SavedSelections,
  type Selection,
  Settings,
} from '@workspace/settings';

import { followProblems } from './alerts.ts';
import type { BackgroundWatch } from './background-watch.ts';
import { alertsFact } from './facts/alerts.ts';
import { BackgroundFact } from './facts/background.ts';
import type { Fact } from './facts/fact.ts';
import { FullWakes } from './full-wakes.ts';
import type { Configured, Status } from './lines/connectors.ts';
import type { ChoiceList } from './lines/narrowing.ts';
import type { StatusLine } from './lines/status-line.ts';
import { Narrowables } from './narrowables.ts';
import { choiceLists, describeNarrowing } from './narrowing.ts';
import { owners } from './owners.ts';
import type { Parsing } from './parsing.ts';
import { keepCause, keepUnloaded } from './pass-causes.ts';
import {
  clearBefore,
  clearOwned,
  clearReplaced,
  keepClearing,
} from './replaced.ts';
import { countRows } from './rows.ts';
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
// again. A disposal ends what it asks the connectors in the background.
export class Imports implements Disposable {
  readonly root: string;
  #connectors: readonly Connector[];
  // The names of those loaded since the settings last heard of a load.
  #arrived: readonly string[];
  readonly #narrowables = new Narrowables();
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
  // the connector and imports it now. Gives whether nothing imports it.
  async #saveMiss(
    settings: Settings,
    selection: Selection,
    wait?: CampaignOptions,
  ): Promise<boolean> {
    const { connector } = selection;
    if (settings.unimported.since(connector) !== undefined) return true;
    await using owner = await owners(
      settings,
      settings.directory(selection),
      this.#clock,
    ).campaign(wait);
    if (owner !== undefined && this.#loaded(connector) === undefined)
      settings.unimported.missed(connector);
    return settings.unimported.since(connector) !== undefined;
  }

  // What each list of a connector offers; opening the app is also what makes
  // macOS ask for access. signal stops it.
  async options(
    name: string,
    signal: AbortSignal,
  ): Promise<readonly ChoiceList[]> {
    const choices = await this.connector(name).listChoices(signal);
    const { enabled, disabled } = this.saved();
    return choiceLists(
      choices,
      [...enabled, ...disabled].find(({ connector }) => connector === name),
    );
  }

  // How many rows deleteData would delete now: those of every table that an
  // import of the connector loads into, and of the text read out of its files.
  // It owns the import while it counts, so an import that still stops ends
  // first.
  async countRows(name: string, signal: AbortSignal): Promise<number> {
    const connector = this.connector(name);
    using settings = new Settings(this.root);
    await using _owner = await this.#ownOff(
      settings,
      settings.kept(name),
      signal,
    );
    return await this.#countRows(connector, signal);
  }

  // Deletes all that a connector that is off loaded, with the files it stored
  // and the text read out of them, and gives how many rows that were. Its
  // selection stays, and it stays off. Once it counted the rows, the settings
  // keep that the data must go until it went, so a deletion that fails or is
  // stopped is finished by the same call again, or by the next sync or the watch.
  async deleteData(name: string, signal: AbortSignal): Promise<number> {
    const connector = this.connector(name);
    using settings = new Settings(this.root);
    const kept = settings.kept(name);
    await this.#warehouse.declare();
    let rows: number;
    {
      // Owned before the settings say that the data must go, which a watch hears
      // and would clear before the rows are counted.
      await using _owner = await this.#ownOff(settings, kept, signal);
      rows = await this.#countRows(connector, signal);
      settings.discard(name);
      await clearOwned(settings, connector, kept, signal);
    }
    await clearReplaced(settings, connector, this.#clock, signal);
    return rows;
  }

  // Owns the import of a connector that is off, once the one that still stops
  // ended. It rejects once the connector is on again.
  async #ownOff(settings: Settings, kept: Selection, signal: AbortSignal) {
    using off = settings.off(kept.connector, this.#clock);
    return await owners(
      settings,
      settings.directory(kept),
      this.#clock,
    ).campaign({
      timeout: Number.POSITIVE_INFINITY,
      signal: AbortSignal.any([off.signal, signal]),
    });
  }

  async #countRows(connector: Connector, signal: AbortSignal): Promise<number> {
    return await countRows(
      this.#warehouse.url,
      connector.name,
      await connector.tables(signal),
      signal,
    );
  }

  saved(): SavedSelections {
    using settings = new Settings(this.root);
    return settings.saved();
  }

  // Saves the selections of the connectors it names and turns them on; every
  // other connector stays as it is. An import that a changed selection replaces,
  // on or off, stops when one runs it, and what it loaded is then cleared, since
  // its checkpoints do not say which selection they are of. Gives each clear that
  // failed: its selection is saved, status shows why, and the next sync or the
  // watch tries it again before the connector loads. signal stops the wait for
  // an import to stop, and the clears not begun.
  async select(
    selections: readonly Selection[],
    signal: AbortSignal,
  ): Promise<readonly { readonly connector: string; readonly error: Error }[]> {
    using settings = new Settings(this.root);
    settings.select(selections, { facts: (name) => this.connector(name) });
    const uncleared = [];
    for (const { connector } of selections) {
      const failure = await clearBefore(
        settings,
        this.connector(connector),
        this.#clock,
        signal,
        () => this.#warehouse.declare(),
      );
      if (failure !== undefined)
        uncleared.push({ connector, error: failure.error });
    }
    return uncleared;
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

  // A connector with a saved selection is known also when it is not loaded, so
  // a user connector whose folder is gone can be turned off, and its sync says
  // why it does not load.
  #checkKnown(names: readonly string[]): void {
    const { enabled, disabled } = this.saved();
    const known = [
      ...new Set([
        ...this.names,
        ...[...enabled, ...disabled].map(({ connector }) => connector),
      ]),
    ];
    const unknown = names.filter((name) => !known.includes(name));
    if (unknown.length > 0)
      throw new Error(
        `Unknown connector ${unknown.join(', ')}. The connectors are ${known.join(', ')}.`,
      );
  }

  // Where every sync of these imports meets the others: a pass of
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
  // the observer, each once what its new selection replaced is cleared. A sync
  // of all also finishes the deletion of the data of each connector that is off.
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
    this.#checkKnown(only ?? []);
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
            const uncleared = await clearBefore(
              settings,
              connector,
              this.#clock,
              stopped,
            );
            if (uncleared !== undefined) {
              own(failed(connector, uncleared.error));
              return lines;
            }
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
  // yet; with none enabled it waits for one. A connector with rows that must go,
  // on or off, is cleared first, and tried again until it is (keepClearing).
  // Once the user signs in to Google,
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
    this.#checkKnown(only ?? []);
    using settings = new Settings(this.root);
    for (const name of only ?? [])
      if (!settings.enabled().some(({ connector }) => connector === name))
        throw new Error(notEnabled(name));
    await this.#parsing.prepare();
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
    // The connectors that are being cleared.
    const clearing = new Set<string>();
    // Those whose clear only a person can heal, while their rows must go.
    let unhealed = new Set<string>();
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
    const replaced = () =>
      settings.replaced
        .connectors()
        .filter((connector) => only?.includes(connector) ?? true);
    let idle = false;
    observer.start();
    if (this.#background.runsHere) watches.push(this.#lookForWarehouse(ended));
    try {
      for (;;) {
        await this.#loadMissing([
          ...enabled(),
          ...replaced().map((connector) => ({ connector })),
        ]);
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
        const uncleared = new Set(replaced());
        unhealed = unhealed.intersection(uncleared);
        for (const name of uncleared
          .difference(clearing)
          .difference(unhealed)) {
          const connector = this.#loaded(name);
          if (connector === undefined) continue;
          clearing.add(name);
          watches.push(
            keepClearing(
              settings,
              connector,
              this.#clock,
              wakes,
              (error) => {
                shown(observer, connector)(failed(connector, error));
                problems.changed();
              },
              ended,
            )
              .then((end) => {
                clearing.delete(name);
                if (end === 'refused') unhealed.add(name);
                changed.broadcast();
              })
              .catch((error: unknown) => broken.abort(error)),
          );
        }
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
                .then((nothingImports) => {
                  if (nothingImports) this.#keepUnloaded(settings, selection);
                })
                .catch((error: unknown) => broken.abort(error))
                .finally(() => {
                  missed.delete(directory);
                }),
            );
            continue;
          }
          // Nothing of it may load before it is cleared.
          if (uncleared.has(connector.name)) continue;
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
              (end) => {
                stopStep(
                  `${connector.title}'s watch ended: ${end}`,
                  this.#clock,
                );
                if (end !== 'removed') return;
                watched.delete(directory);
                changed.broadcast();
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

  // Each enabled connector, or each one named, run side by side and shown
  // through the observer, which hears when signal aborts. Gives whether every
  // import loaded. Once signal aborts, it rejects with its reason after every
  // import ended.
  async #each(
    only: readonly string[] | undefined,
    observer: SyncObserver,
    signal: AbortSignal,
    each: (run: SyncRun) => Promise<void>,
  ): Promise<boolean> {
    using settings = new Settings(this.root);
    this.#tellLoaded(settings);
    const selections = settings.enabled();
    // Those that are off, whose data the user deleted.
    const deleted =
      only === undefined
        ? settings.replaced
            .connectors()
            .filter((name) =>
              selections.every(({ connector }) => connector !== name),
            )
            .map((name) => this.#loaded(name))
            .filter((connector) => connector !== undefined)
        : [];
    if (selections.length === 0 && deleted.length === 0)
      throw new Error('No connector is enabled; run: setup');
    const wanted =
      only?.map((name) => {
        const selection = selections.find(
          ({ connector }) => connector === name,
        );
        if (selection === undefined) throw new Error(notEnabled(name));
        return selection;
      }) ?? selections;
    await this.#warehouse.declare();
    // Syncs and watches read the files they store.
    await this.#parsing.prepare();
    await using store = this.#flightStore();
    const flights = new SingleFlight(store);
    const imports = [];
    // The enabled connectors that are not loaded cannot sync, and the others
    // still do.
    const unloaded: Selection[] = [];
    for (const selection of wanted) {
      const connector = this.#loaded(selection.connector);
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
        failed({ name }, this.#keepUnloaded(settings, selection)),
      );
    }
    await Promise.all([
      ...imports.map(({ connector, selection }) =>
        each({
          settings,
          flights,
          connector,
          selection,
          show: show(connector),
        }),
      ),
      ...deleted.map(async (connector) => {
        try {
          const uncleared = await clearBefore(
            settings,
            connector,
            this.#clock,
            signal,
          );
          if (uncleared !== undefined)
            show(connector)(failed(connector, uncleared.error));
        } catch (error) {
          if (!signal.aborted) throw error;
        }
      }),
    ]);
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
    // Read before the first wait, so it is all of one moment.
    const saved = settings.saved();
    const enabled = saved.enabled.map((selection) => ({
      refusal: this.#refusal(settings, selection),
      causes: settings.causes.of(selection.connector),
      phases: settings.progress.of(selection.connector),
      begun: begun(settings, selection.connector),
      configured: this.#configured(selection.connector, selection),
    }));
    const disabled = [
      ...saved.disabled.map((selection) => ({
        name: selection.connector,
        selection,
      })),
      ...this.#neverSetUp(saved).map((name) => ({ name, selection: null })),
    ].map(({ name, selection }) => ({
      configured: this.#configured(name, selection),
      text: this.#loaded(name)?.view(attachmentText),
    }));
    await this.#narrowables.discover(this.connectors, signal);
    return await readStatus(
      this.#warehouse.url,
      enabled,
      disabled,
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
    // Nothing that another process holds changed, so only this feed hears it.
    const corrected = (connector: string) => {
      hints.emit('hint', { kind: 'settings', connectors: [connector] });
    };
    this.#narrowables.on('corrected', corrected);
    using _ = {
      [Symbol.dispose]: () => {
        this.#narrowables.off('corrected', corrected);
      },
    };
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

  #neverSetUp({ enabled, disabled }: SavedSelections): readonly string[] {
    const saved = new Set(
      [...enabled, ...disabled].map(({ connector }) => connector),
    );
    return this.names.filter((name) => !saved.has(name));
  }

  // A connector that is not loaded is taken for the user's own: the built-in
  // ones ship with the host. What it can be narrowed by is read when the status
  // copies it, after the warehouse answered, so what a discovery told meanwhile
  // counts.
  #configured(name: string, saved: Selection | null): Configured {
    const connector = this.#loaded(name);
    const narrowables = this.#narrowables;
    return {
      connector: name,
      title: this.title(name),
      group: connector?.group ?? 'own',
      excludes: connector?.excludes ?? [],
      get narrowable() {
        return narrowables.of(connector);
      },
      narrowing: saved && describeNarrowing(saved),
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

  // Keeps why an enabled connector that is not loaded cannot be imported, in
  // the words of its status, as the error of its newest import, and gives it.
  #keepUnloaded(settings: Settings, selection: Selection): string {
    const { connector } = selection;
    const refusal = this.#refusal(settings, selection);
    if (refusal === undefined) throw new TypeError(`${connector} is loaded`);
    const error = refused(connector, refusal);
    keepUnloaded(settings, connector, error);
    return error;
  }

  [Symbol.dispose](): void {
    this.#narrowables[Symbol.dispose]();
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

// Owns the import once no other process does, then watches it in each full wake
// until the watch ends on its own. removed: its connector was turned off or
// given another selection. returned: its watch stopped by itself. Once signal
// aborts, the wait or the watch stops, and it rejects with the signal's reason.
async function keepCurrent(
  run: ImportRun<PassSummary | Skip>,
  observer: WatchObserver,
  wakes: FullWakes,
  clock: WallClock,
  signal: AbortSignal,
): Promise<'removed' | 'returned'> {
  const { settings, connector, selection, show } = run;
  const election = owners(settings, settings.directory(selection), clock);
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
  return outcome.status === 'removed' ? 'removed' : 'returned';
}

// From when on the passes of a connector say what its import is, as Postgres
// reads an instant: never while rows of an earlier one must still go.
function begun(settings: Settings, connector: string): Enabled['begun'] {
  const cleared = settings.replaced.begun(connector);
  if (cleared === undefined) return { at: '-infinity', why: null };
  return settings.replaced.of(connector).length > 0
    ? { at: 'infinity', why: cleared.why }
    : cleared;
}

// Why a connector named to a sync or a watch does not run, and what to do.
function notEnabled(name: string): string {
  return `${name} is not enabled; run: enable ${name}`;
}
