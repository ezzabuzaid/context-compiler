import { channel } from 'node:diagnostics_channel';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { type SemaphoreSlim, timeout, untilAborted } from '@zukhruf/async';
import {
  CheckpointStore,
  ConsumerGroup,
  type Format,
} from '@zukhruf/checkpoint';
import { SqliteDatabase } from '@zukhruf/database/sqlite';
import { open } from '@zukhruf/sqlite-open';

import {
  type Catalog,
  Connection,
  Copy,
  CopyConfiguration,
  type CopyOutcome,
  type DerivedDataset,
  DerivedDatasetError,
  DerivedDatasetsError,
  type DocumentParser,
  DocumentText,
  EscalatedFailure,
  type FailureType,
  Pipeline,
  type PipelineClock,
  PipelineError,
  type ResumedPartition,
  type Source,
  StoredRowsRefusedError,
  type Stream,
  StreamChangeError,
  StreamStatus,
  TargetOwnedError,
  WatchError,
  errorMessage,
} from '@eltjs/elt';
import {
  ComputedDataset,
  PostgresColumns,
  PostgresDestination,
  PostgresSyncHistory,
  type PostgresTable,
} from '@eltjs/elt-postgresql';
import {
  GoogleGrantRevokedError,
  type GoogleRequester,
  statusOf,
} from '@eltjs/google-auth';
import type { ImportScope } from '@eltjs/source-apple-macos/import-scope';
import {
  ConnectorRemovedError,
  type Selection,
  type Settings,
} from '@workspace/settings';

import { type Choice, type Row, type Rows, isRow } from './choice.ts';
import { since, until } from './day-bound.ts';

export type { Selection } from '@workspace/settings';

// What the host running a connector offers it.
export type ConnectorHost = {
  // The home folder of the user whose apps the connectors read: each
  // connector finds its app's stores under it.
  readonly home: string;
  // The environment the EventKit helper runs with, as the host's own
  // process has it: its TZ gives an all-day item its dates.
  readonly env: NodeJS.ProcessEnv;
  readonly documentParser: DocumentParser;
  // The compiled EventKit helper Calendar and Reminders read through, in
  // @eltjs/sdk-apple-eventkit's dist.
  readonly eventKitHelper: string;
  // The clock of every pipeline a connector builds: a host gives globalThis,
  // a test a fake clock that it moves (elt ADR 0019).
  readonly clock: PipelineClock;
  // The postgres:// URL of the one database every import loads into, with
  // its sync history and checkpoints. The host applies elt-postgresql's
  // warehouse declaration to it before the first pass (its ADR 0014).
  readonly warehouse: string;
  // The semaphore every pipeline a connector builds admits its passes
  // through. A host gives one to all its connectors, so its process runs at
  // most that many passes at once (elt ADR 0044).
  readonly admission: SemaphoreSlim;
  // The user's Google account, for content an app keeps in Google, such as
  // Calendar attachments in Drive and Gmail. Without it, that stays a link.
  readonly google?: {
    // Rejects with a GoogleSignInMissingError while the user must sign in
    // first.
    session(scopes: readonly string[]): Promise<GoogleRequester>;
    // Whether the user is signed in and Google has not refused that sign-in
    // since, with no request to Google.
    signedIn(): Promise<boolean>;
  };
};

// The host has no Google sign-in that works, and got none from the user.
export class GoogleSignInMissingError extends Error {
  override name = 'GoogleSignInMissingError';
}

// Whether Google refused the session itself, as once the user revoked the
// sign-in: with a 401 while its access token is still young, else when it is
// refreshed. elt's Calendar source gives the answer as the cause of an error that
// names the attachment. A copy of the rule by which its
// google-calendar-attachments.ts drops the session: change both.
export function refusesGoogleSession(error: unknown): boolean {
  const answer =
    Error.isError(error) && error.cause !== undefined ? error.cause : error;
  return statusOf(answer) === 401 || GoogleGrantRevokedError.matches(answer);
}

// What a connector reads: an Apple app, macOS itself, another app on this Mac
// or a website. own is the user's own connector, whatever it reads.
export type ConnectorGroup = 'apple' | 'macos' | 'apps' | 'web' | 'own';

// What macOS asks the user for before a program may read an app's store.
export const permissions = [
  'full-disk-access',
  'contacts',
  'calendars',
  'reminders',
] as const;

export type Permission = (typeof permissions)[number];

// The connector as its manifest gives it, and the folder the manifest was read
// from.
export type ConnectorIdentity = {
  readonly name: string;
  readonly title: string;
  readonly group: ConnectorGroup;
  // What the connector leaves out, each in a person's words; none by default.
  readonly excludes?: readonly string[];
  // The permissions it cannot read without; none by default.
  readonly permissions?: readonly Permission[];
  // Whether people send each other voice notes in what it reads, whose words a
  // speech model gives; not by default.
  readonly voiceNotes?: boolean;
  readonly folder: string;
};

// A query a reader inlines as a CTE named after the file: a plain SELECT over
// the connector's views, since a reader's session is read-only.
export type Preset = {
  readonly name: string;
  readonly file: string;
};

// none: what an import that chooses none of the list loads.
type ChoiceTitle = Pick<Choice, 'scope' | 'title'> & {
  readonly none: 'everything' | 'nothing';
};

export type ChoiceOptions = Choice & {
  readonly options: readonly { readonly id: string; readonly label: string }[];
};

// The failures of a copy that an import heals with a clear, since elt leaves
// them to its host and each later pass would fail alike: its stream changed a
// declaration, such as its primary key, since its checkpoint was saved (elt ADR
// 0006), or the warehouse refuses its stored rows for the type or the shape of
// a column (elt ADR 0057).
type ClearableError =
  StreamChangeError | (StoredRowsRefusedError & { readonly refusal: 'type' });

// A 'conflict' of the stored rows with a constraint of the table stays a
// failure: the rows of a load from the start can break it too, so a clear could
// lose rows and heal nothing. A stream that lists every row never comes here
// for its types, since elt loads it again by itself (elt ADR 0052).
function isClearable(error: unknown): error is ClearableError {
  return (
    error instanceof StreamChangeError ||
    (error instanceof StoredRowsRefusedError && error.refusal === 'type')
  );
}

// How long the views of two connectors whose names could give one view are
// waited for while a host loads them: no source of a shipped connector reads
// anything to name its streams.
const viewsLimitMs = 5000;

// The dataset of every connector that stores files, as view() takes it.
export const attachmentText = 'attachmentText';

// What an import publishes when it clears a copy, on a node:diagnostics_channel
// channel, as elt publishes its passes on passChannels: a subscriber tells
// its own import by the async context the message comes in.
export const clearedChannel = channel('context-compiler:copy.cleared');

/**
 * A copy that could not go on from what it stored, for the reason that error
 * gives: the import cleared its rows and its checkpoint, so its next pass
 * loads the stream from the start.
 */
export class CopyCleared {
  readonly copy: Copy<PostgresTable>;
  readonly error: ClearableError;
  constructor(copy: Copy<PostgresTable>, error: ClearableError) {
    this.copy = copy;
    this.error = error;
  }
}

// How one pass or watch of an import ended, for its host to show.
export type ImportOutcome =
  // The passes ran; the import's sync history records how each stream went.
  | { readonly status: 'imported' }
  // The user turned the connector off or gave it another selection while its
  // pass ran.
  | { readonly status: 'removed' }
  // No connection could be built; the settings keep why, for status.
  | { readonly status: 'unconnected'; readonly error: unknown };

// What a pipeline of an import runs. The caller disposes it once the pipeline
// ends, which closes the connection of the file storage (elt ADR 0040).
type Wiring = {
  readonly connections: readonly [
    Connection<PostgresTable>,
    ...Connection<PostgresTable>[],
  ];
  readonly derived: readonly DerivedDataset<PostgresTable>[];
} & AsyncDisposable;

// The connector for one Mac app. A subclass declares the app's facts and its
// sources; this class lists what it can be narrowed by, builds its load and
// words its selection and failures the same way for every connector and host.
export abstract class Connector {
  readonly name: string;
  readonly title: string;
  readonly group: ConnectorGroup;
  readonly excludes: readonly string[];
  readonly permissions: readonly Permission[];
  readonly voiceNotes: boolean;
  // Where the connector keeps its presets, beside its manifest; it may not
  // exist.
  readonly presetsFolder: string;
  // What a date range selects, or null when this app's records have no date.
  abstract readonly datedBy: string | null;
  // What to know before narrowing this connector, such as how the app's
  // collections nest.
  readonly note?: string;
  // The streams listing the accounts or collections an import can be
  // narrowed to.
  protected abstract readonly choices: readonly Choice[];
  // For a connector with no choices: a stream read only to show the app's store
  // opens.
  protected readonly probe?: string;
  // Streams whose rows belong to no account or collection: a narrowed import
  // cannot attribute them, so it leaves them out.
  protected abstract readonly unscoped: readonly string[];
  // File streams that copy the app's own store rather than attachments; they
  // load metadata only.
  protected abstract readonly storeCopies: readonly string[];
  // Data the import keeps in step with what it loads, such as Mail's
  // mail_content_status view, each named by view(); the pipeline refreshes it
  // after each pass.
  protected derived(
    _destination: PostgresDestination,
  ): readonly DerivedDataset<PostgresTable>[] {
    return [];
  }

  protected readonly host: ConnectorHost;

  constructor(host: ConnectorHost, identity: ConnectorIdentity) {
    this.host = host;
    this.name = identity.name;
    this.title = identity.title;
    this.group = identity.group;
    this.excludes = identity.excludes ?? [];
    this.permissions = identity.permissions ?? [];
    this.voiceNotes = identity.voiceNotes ?? false;
    this.presetsFolder = join(identity.folder, 'presets');
  }

  // Read when asked, so a preset added to a user connector's folder is offered
  // without a restart.
  presets(): Preset[] {
    if (!existsSync(this.presetsFolder)) return [];
    return readdirSync(this.presetsFolder)
      .filter((file) => file.endsWith('.sql'))
      .sort()
      .map((file) => ({
        name: file.slice(0, -'.sql'.length),
        file: join(this.presetsFolder, file),
      }));
  }

  // The elt sources that read the app, such as the Chromium source every
  // Chromium browser shares and one that reads what only Dia keeps. An import
  // loads all of them into the warehouse, one connection for each. They declare
  // every stream that importSources gives, since a clear knows only these.
  protected abstract sources(
    scope: ImportScope,
  ): readonly [Source, ...Source[]];

  // The sources an import loads from, given the import's folder for the files
  // a source keeps of its own, such as an HTTP cache; listing choices reads
  // sources(scope).
  protected importSources(
    { scope }: Selection,
    _directory: string,
  ): readonly [Source, ...Source[]] | Promise<readonly [Source, ...Source[]]> {
    return this.sources(scope);
  }

  // The scope an import uses for what its selection leaves out.
  defaultScope(): ImportScope {
    return {};
  }

  narrowsBy(kind: Choice['scope']): boolean {
    return this.choices.some(({ scope }) => scope === kind);
  }

  // The lists that an import can be narrowed by, with no read of the app.
  get lists(): readonly ChoiceTitle[] {
    return this.choices.map(({ scope, title, none }) => ({
      scope,
      title,
      none: none ?? 'everything',
    }));
  }

  // Whether an import copies files, and so has attachments to leave out. signal
  // stops the discovery of the sources' streams, which tells it.
  async storesFiles(signal: AbortSignal): Promise<boolean> {
    const catalogs = await Promise.all(
      this.sources(this.defaultScope()).map((source) =>
        discovered(source, signal),
      ),
    );
    return catalogs.some(({ streams }) =>
      streams.some((stream) => this.#transfersFiles(stream)),
    );
  }

  #transfersFiles({ name, supportsFileTransfer }: Stream): boolean {
    return supportsFileTransfer === true && !this.storeCopies.includes(name);
  }

  async signedInToGoogle(): Promise<boolean> {
    return (await this.host.google?.signedIn()) ?? false;
  }

  // What a selection of this connector covers, in a person's words.
  describe(scope: ImportScope): string {
    const parts = [
      ...this.choices.flatMap(({ scope: ids, title }) => {
        const count = scope[ids]?.length;
        if (count === undefined) return [];
        return [
          `${count} ${count === 1 ? title.replace(/(x)es$|s$/, '$1') : title}`,
        ];
      }),
      ...(scope.startAt === undefined
        ? []
        : [`from ${since.show(scope.startAt)}`]),
      ...(scope.endAt === undefined
        ? []
        : [`until ${until.show(scope.endAt)}`]),
    ];
    return parts.length === 0 ? 'everything' : parts.join(', ');
  }

  // The connector's title and what a selection of it covers, as one phrase.
  titled(scope: ImportScope): string {
    const covers = this.describe(scope);
    return covers === 'everything' ? this.title : `${this.title} (${covers})`;
  }

  // The name of a relation this connector's imports publish in the one
  // warehouse every connector loads into, the reader view of a stream or a
  // derived dataset: the connector's name first, so two connectors' messages
  // never share a view. Mail's inlineAttachments reads as
  // mail_inline_attachments, Notification Center's notifications as
  // notification_center_notifications.
  view(stream: string): string {
    const snake = stream.replaceAll(
      /[A-Z]/g,
      (letter) => `_${letter.toLowerCase()}`,
    );
    return `${this.name.replaceAll('-', '_')}_${snake}`;
  }

  // The rows of the streams this connector can be narrowed by. Opening the
  // app's store is also what makes macOS ask for access, so a denial fails
  // here, before anything is selected. Each stream is read from the source
  // that declares it. signal stops the discovery of each source's streams.
  async choiceRows(signal: AbortSignal): Promise<Rows> {
    const declared = await Promise.all(
      this.sources(this.defaultScope()).map(async (source) => ({
        source,
        catalog: await discovered(source, signal),
      })),
    );
    const streams =
      this.probe === undefined
        ? this.choices.map(({ stream }) => stream)
        : [this.probe];
    const undeclared = streams.filter(
      (stream) =>
        !declared.some(({ catalog }) =>
          catalog.streams.some(({ name }) => name === stream),
        ),
    );
    if (undeclared.length > 0)
      throw new TypeError(
        `No source of the ${this.title} connector declares the stream ${undeclared.join(', ')}`,
      );
    const rows = new Map<string, Row[]>();
    for (const { source, catalog } of declared) {
      const read = streams.filter((stream) =>
        catalog.streams.some(({ name }) => name === stream),
      );
      if (read.length > 0) await this.#readChoices(source, catalog, read, rows);
    }
    return rows;
  }

  async #readChoices(
    source: Source,
    catalog: Catalog,
    streams: readonly string[],
    rows: Map<string, Row[]>,
  ): Promise<void> {
    const configurations = streams.map(
      (stream) =>
        new CopyConfiguration(catalog.get(stream), {
          syncMode: 'full_refresh',
          destinationSyncMode: 'overwrite',
        }),
    );
    // A choices read has no checkpoint: each extract starts from no state,
    // with the map states of a claim that no run commits, as elt gives a
    // full refresh (elt ADR 0038).
    const uncommitted = new ConsumerGroup(
      'choices',
      new CheckpointStore(new SqliteDatabase(open(':memory:'))),
    );
    const none: Format<null> = {
      version: 1,
      encode: () => null,
      decode: () => null,
    };
    const resumed = new Map(
      await Promise.all(
        configurations.map(
          async (configuration): Promise<[string, ResumedPartition[]]> => [
            configuration.stream.name,
            await Promise.all(
              (configuration.stream.partitionKey === undefined
                ? [{ scope: '0', partition: null }]
                : source.partitionsOf(configuration)
              ).map(async ({ scope, partition }) => ({
                scope,
                partition,
                state: null,
                states: await uncommitted.claim(
                  { stream: configuration.stream.name, partition: scope },
                  none,
                ),
              })),
            ),
          ],
        ),
      ),
    );
    for await (const message of source.read(configurations, resumed, {
      clock: this.host.clock,
    })) {
      if (message instanceof StreamStatus) {
        if (message.status === 'FAILED') throw message.error;
        continue;
      }
      if (!('type' in message) && message.stream !== this.probe) {
        const { data } = message;
        if (!isRow(data))
          throw new TypeError(
            `Stream ${message.stream} emitted a record that is not an object`,
          );
        rows.set(message.stream, [...(rows.get(message.stream) ?? []), data]);
      }
    }
  }

  async listChoices(signal: AbortSignal): Promise<ChoiceOptions[]> {
    const rows = await this.choiceRows(signal);
    return this.choices.map((choice) => ({
      ...choice,
      options: (rows.get(choice.stream) ?? []).map((row) => ({
        id: choice.id(row),
        label: choice.label(row, rows) ?? choice.id(row),
      })),
    }));
  }

  // One pass of this connector's import, as every host runs it inside the
  // import's flight: stopped once the user turns the connector off or signal
  // aborts, as a flight's lease does once the flight is no longer its
  // leader's, its outcome in the import's sync history, and in the settings
  // any failure that history could not record, a failure to connect among
  // them. The pipeline brings the import's derived data, such as the text of
  // the files it stored, in step before the run ends, also when some copies
  // failed, from what did commit.
  async import(
    settings: Settings,
    selection: Selection,
    signal: AbortSignal,
  ): Promise<ImportOutcome> {
    return this.#load(
      settings,
      selection,
      signal,
      async (pipeline, stopped) => {
        try {
          try {
            await pipeline.run({ signal: stopped });
          } catch (error) {
            if (
              !(error instanceof PipelineError) ||
              !error.errors.some(isClearable)
            )
              throw error;
            // A cleared copy loads from the start, with no checkpoint and no
            // stored row that its stream could differ from again.
            await clearRefused(pipeline, error.results);
            await pipeline.run({ signal: stopped });
          }
        } catch (error) {
          // A stopped run can reject with what the stop cut short, such as a
          // copy's failure; the caller gets its own reason, a string or any
          // other value included.
          stopped.throwIfAborted();
          throw error;
        }
      },
    );
  }

  // Keeps this connector's import current: a pass at once, then one for each
  // change its source reports, each recorded in the import's sync history. A
  // cleared copy loads again when the watch retries it, seconds later and with
  // no change of the app, as it retries every copy that failed for a system
  // reason.
  // The pipeline refreshes the import's derived data after each pass, in the
  // background, so the import never waits on it.
  // Ends once the user turns the connector off or gives it another selection,
  // once its source's change signals cannot be declared or break the contract,
  // or quietly once signal aborts; otherwise it lasts as long as the process.
  async watch(
    settings: Settings,
    selection: Selection,
    signal: AbortSignal,
  ): Promise<ImportOutcome> {
    return this.#load(
      settings,
      selection,
      signal,
      async (pipeline, stopped, removal) => {
        for await (const event of pipeline.watch({ signal: stopped }))
          if (event.kind === 'pass')
            await clearRefused(pipeline, event.outcomes);
        // A watch ends quietly on abort, where a run throws its reason.
        removal.throwIfAborted();
      },
    );
  }

  async #load(
    settings: Settings,
    selection: Selection,
    // The caller's own stop, which the load combines with the removal.
    signal: AbortSignal,
    load: (
      pipeline: Pipeline<PostgresTable>,
      // The removal combined with the caller's own stop.
      stopped: AbortSignal,
      removal: AbortSignal,
    ) => Promise<unknown>,
  ): Promise<ImportOutcome> {
    using removal = settings.removal(selection, this.host.clock);
    const stopped = AbortSignal.any([removal.signal, signal]);
    let built;
    try {
      built = await this.connections(
        settings.directory(selection),
        selection,
        stopped,
      );
    } catch (error) {
      // A removal or a stop during the discovery is no failure to connect.
      if (error instanceof ConnectorRemovedError) return { status: 'removed' };
      if (signal.aborted && error === signal.reason) throw error;
      settings.saveConnectionFailure(
        selection,
        Error.isError(error) ? error.message : String(error),
      );
      return { status: 'unconnected', error };
    }
    settings.clearConnectionFailure(selection);
    await using wiring = built;
    const { connections, derived } = wiring;
    const history = new PostgresSyncHistory({ url: this.host.warehouse });
    try {
      await load(
        new Pipeline({
          connections,
          history,
          derived,
          clock: this.host.clock,
          admission: this.host.admission,
        }),
        stopped,
        removal.signal,
      );
    } catch (error) {
      if (error instanceof ConnectorRemovedError) return { status: 'removed' };
      // A caller that stopped the import, as a flight's lost lease does, made
      // no failure: the history recorded the pass cancelled, and the run that
      // goes on records its own outcome.
      if (signal.aborted && error === signal.reason) throw error;
      // The history recorded each failure these hold: what each copy did not
      // load, or why the watch stopped.
      if (error instanceof PipelineError || error instanceof WatchError)
        return { status: 'imported' };
      // A failure the host must act on, such as a pool deprecated by a newer
      // host on the Mac: the connection did not fail, so status keeps none,
      // and the caller ends with it (elt ADR 0037).
      if (error instanceof EscalatedFailure) throw error;
      // No history recorded this one, such as the history's own failure to
      // install, so the settings keep it where status reads it.
      settings.saveConnectionFailure(
        selection,
        Error.isError(error) ? error.message : String(error),
      );
      throw error;
    }
    return { status: 'imported' };
  }

  // The streams of the connector's sources, loaded incrementally into the
  // host's warehouse, which also keeps their checkpoints, and read through
  // each stream's documented view, named by view(), with attachment copies in
  // the warehouse's own file storage: one connection for each source, named
  // `<connector>:<source identity>`, such as mail:apple-mail, so the sync
  // history tells each connector's passes apart. Two sources that declare one
  // stream are two writers of its table, which the destination refuses rather
  // than mixing their rows. Its derived datasets are its own and, when it
  // stores files, attachment_text, the text of each file any of its sources
  // stored. signal stops the discovery of each source's streams, which shape
  // the copies.
  async connections(
    directory: string,
    selection: Selection,
    signal: AbortSignal,
  ): Promise<Wiring> {
    const { scope, includeAttachments } = selection;
    const sources = await this.importSources(selection, directory);
    const narrowed = Object.keys(scope).length > 0;
    // The folder of the files a source keeps of its own, such as an HTTP
    // cache.
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    return this.#wired(
      sources,
      {
        copied: ({ name }) => !(narrowed && this.unscoped.includes(name)),
        withFiles: (stream) =>
          includeAttachments && this.#transfersFiles(stream),
      },
      signal,
    );
  }

  // Empties every table that an import of this connector loads into, with the
  // files it stored and the text read out of them, and forgets how far it got,
  // whatever its selection left out: an import before it can have loaded that,
  // so it reads no selection, and one that a source refuses is cleared too.
  // It reads nothing of the app, so it needs no access and no sign-in. Until it
  // resolves, some of it can remain, and the same clear again removes the rest.
  // A table that another connector writes holds no row of this one, so it stays
  // as it is. The caller owns the import. signal stops the discovery of the
  // streams.
  async clear(signal: AbortSignal): Promise<void> {
    // elt keeps the checkpoint of a copy that stores files apart from that of
    // one that does not, and only the first knows the files.
    for (const files of (await this.storesFiles(signal))
      ? [true, false]
      : [false]) {
      await using wiring = await this.#everyCopy(files, signal);
      const { connections, derived } = wiring;
      await clearOwn(
        new Pipeline({
          connections,
          derived,
          history: new PostgresSyncHistory({ url: this.host.warehouse }),
          clock: this.host.clock,
          // A clear runs no pass, so it takes no permit.
          admission: this.host.admission,
        }),
      );
    }
  }

  // Whether what clear rejected with can pass by itself, in elt's words: only a
  // person heals a config failure. elt wraps the failure of a derived dataset.
  clearFailureType(error: unknown): FailureType {
    return error instanceof DerivedDatasetError ||
      error instanceof DerivedDatasetsError
      ? this.clearFailureType(error.cause)
      : new PostgresSyncHistory({ url: this.host.warehouse }).failureType(
          error,
        );
  }

  // The names of the reader views over the tables that clear empties, whether
  // the warehouse has them or not.
  async tables(signal: AbortSignal): Promise<readonly string[]> {
    await using wiring = await this.#everyCopy(true, signal);
    return [
      ...wiring.connections.flatMap(({ steps }) =>
        steps.map(({ to }) => to.name),
      ),
      ...wiring.derived
        .filter((dataset) => dataset instanceof ComputedDataset)
        .map(({ name }) => name),
    ];
  }

  // Throws when a view of this connector is also one of those: a view has one
  // writer, so the rows of the other would never load. Only connectors whose
  // names begin alike, as notes and notes-x do, can share a view, and only those
  // are asked for their streams.
  async refuseSharedViews(others: readonly Connector[]): Promise<void> {
    const near = others.filter(
      (other) =>
        other.view('').startsWith(this.view('')) ||
        this.view('').startsWith(other.view('')),
    );
    if (near.length === 0) return;
    using limit = timeout(viewsLimitMs, { clock: this.host.clock, ref: true });
    for (const other of near) {
      let views;
      try {
        views = await Promise.all(
          [this, other].map((connector) => connector.tables(limit.signal)),
        );
      } catch (error) {
        throw new Error(
          `The views of ${this.title} could not be compared with those of ${other.title}, whose name begins alike: ${limit.signal.aborted ? `one of them did not name its streams within ${viewsLimitMs / 1000} seconds` : errorMessage(error)}`,
          { cause: error },
        );
      }
      const [own = [], taken = []] = views;
      const shared = own.find((view) => taken.includes(view));
      if (shared !== undefined)
        throw new Error(
          `${this.title} and ${other.title} both give the view marts.${shared}, which only one connector can fill; give ${this.title} another name`,
        );
    }
  }

  #everyCopy(files: boolean, signal: AbortSignal) {
    return this.#wired(
      this.sources(this.defaultScope()),
      {
        copied: () => true,
        withFiles: (stream) => files && this.#transfersFiles(stream),
      },
      signal,
    );
  }

  async #wired(
    sources: readonly [Source, ...Source[]],
    {
      copied,
      withFiles,
    }: {
      readonly copied: (stream: Stream) => boolean;
      readonly withFiles: (stream: Stream) => boolean;
    },
    signal: AbortSignal,
  ): Promise<Wiring> {
    const destination = new PostgresDestination({ url: this.host.warehouse });
    const files = destination.files();
    const load = async (source: Source) => {
      const connectionName = `${this.name}:${source.identity}`;
      const { streams } = await discovered(source, signal);
      const copies = streams.filter(copied).map((stream) => ({
        stream,
        target: destination.table(
          this.view(stream.name),
          withFiles(stream)
            ? (columns) => [
                ...PostgresColumns.fromSchema(stream.jsonSchema),
                columns.text('attachmentRef').from(stream.file.store(files)),
              ]
            : undefined,
        ),
      }));
      const connection = new Connection({
        name: connectionName,
        source,
        destination,
        steps: copies.map(
          ({ stream, target }) =>
            new Copy(stream, target, {
              id: `${connectionName}:${stream.name}`,
              syncMode: 'incremental',
              destinationSyncMode: 'append_dedup',
            }),
        ),
      });
      return {
        connection,
        stored: copies
          .filter(({ stream }) => withFiles(stream))
          .map(({ target }) => target),
      };
    };
    const [first, ...others] = sources;
    const [loaded, ...more] = await Promise.all([
      load(first),
      ...others.map(load),
    ]);
    const stored = [loaded, ...more].flatMap(({ stored }) => stored);
    return {
      connections: [
        loaded.connection,
        ...more.map(({ connection }) => connection),
      ],
      derived: [
        ...this.derived(destination),
        ...(stored.length === 0
          ? []
          : [
              new ComputedDataset({
                into: destination,
                name: this.view(attachmentText),
                description:
                  'One row per file this import stored, with the text its parser extracted, read after each sync. A stored file not read yet has no row, so search results are complete only once the text caught up with the sync. Primary key ref.',
                from: stored,
                compute: new DocumentText({
                  parser: () => this.host.documentParser,
                  files,
                  column: 'attachmentRef',
                }),
              }),
            ]),
      ],
      [Symbol.asyncDispose]: () => files[Symbol.asyncDispose](),
    };
  }
}

// The streams of a source, or the reason of signal once it aborts, also of a
// source that does not hear it.
function discovered(source: Source, signal: AbortSignal): Promise<Catalog> {
  return untilAborted(source.discover({ signal }), signal);
}

// Clears every copy whose target no other copy writes. elt's error does not say
// which target it refused, so only then is each copy cleared on its own.
async function clearOwn(pipeline: Pipeline<PostgresTable>): Promise<void> {
  try {
    await pipeline.clear();
  } catch (error) {
    if (!(error instanceof TargetOwnedError)) throw error;
    for (const copy of pipeline.connections.flatMap(({ steps }) => steps))
      try {
        await pipeline.clear([copy]);
      } catch (refused) {
        if (!(refused instanceof TargetOwnedError)) throw refused;
      }
  }
}

// Clears each copy of a pass that failed with a ClearableError, and says so on
// clearedChannel. A clear drops the rows and the checkpoint, and the next pass
// loads the stream from the start. A reset would keep the rows: ones keyed the
// old way beside the same records keyed the new way (#4456), or ones that the
// warehouse refuses again (#11451). The rows the app no longer holds are lost:
// an import's rows are disposable, and the host repairs what fails (Ezz,
// 2026-11-28). Every other copy keeps its rows and its checkpoint.
async function clearRefused(
  pipeline: Pipeline<PostgresTable>,
  outcomes: readonly CopyOutcome<PostgresTable>[],
): Promise<void> {
  for (const { copy, failures } of outcomes) {
    const refused = failures.map(({ error }) => error).find(isClearable);
    if (refused === undefined) continue;
    await pipeline.clear([copy]);
    clearedChannel.publish(new CopyCleared(copy, refused));
  }
}
