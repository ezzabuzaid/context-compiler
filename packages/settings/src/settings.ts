import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

import type { Clock } from '@zukhruf/async';
import { SqliteDatabase } from '@zukhruf/database/sqlite';
import { type Rows, SqliteDeclaration } from '@zukhruf/schema-drift/sqlite';
import { open } from '@zukhruf/sqlite-open';

import { AlertSettings, alertsDeclaration } from './alerts.ts';
import { FailureCauses, causesDeclaration } from './causes.ts';
import { type Hint, Hints, warn } from './hints.ts';
import { PassProgress, progressDeclaration } from './progress.ts';
import { ReplacedImports, replacedDeclaration } from './replaced.ts';
import { importFolder, parseRow, rowValues } from './selection-row.ts';
import {
  type ConnectorFacts,
  type Selection,
  selectionProblems,
} from './selection.ts';
import {
  TranscriptionChoice,
  transcriptionDeclaration,
} from './transcription.ts';
import { UnimportedConnectors, unimportedDeclaration } from './unimported.ts';
import { UnloadedConnectors, unloadedDeclaration } from './unloaded.ts';
import { WatchRuns, watchRunsDeclaration } from './watch-runs.ts';

// How long a connection waits out another process writing the settings.
const writerWaitMs = 30_000;

// What the user chose, which alerts he has heard, and which rows must go, which
// nothing makes again. A connector that is off keeps its row, with enabled 0;
// the default turns on each selection that an earlier declaration saved, which
// held only connectors that were on.
const chosenName = '@workspace/settings/settings';
const chosenTables = new SqliteDeclaration(
  [
    'CREATE TABLE selections (position INTEGER PRIMARY KEY, connector TEXT NOT NULL UNIQUE, scope TEXT NOT NULL, include_attachments INTEGER NOT NULL, enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)))',
    ...transcriptionDeclaration.statements,
    ...alertsDeclaration.statements,
    ...replacedDeclaration.statements,
  ],
  { name: chosenName },
);

// What the processes that import say of their work, which the next run says
// again. A failure names its import by its folder relative to the root, so a
// store moved to another folder still names it.
const rebuiltName = '@workspace/settings/rebuilt';
const rebuiltTables = new SqliteDeclaration(
  [
    'CREATE TABLE connection_failures (directory TEXT PRIMARY KEY, error TEXT NOT NULL, failed_at TEXT NOT NULL, cause TEXT)',
    ...watchRunsDeclaration.statements,
    ...causesDeclaration.statements,
    ...progressDeclaration.statements,
    ...unloadedDeclaration.statements,
    ...unimportedDeclaration.statements,
  ],
  { name: rebuiltName },
);

// The tables of settings.sqlite. The host applies them, and a Settings only
// checks them (#6879).
class SettingsDeclaration {
  check(database: DatabaseSync): void {
    chosenTables.check(database);
    rebuiltTables.check(database);
  }

  // rows: what a changed declaration does with what the user chose. The rows
  // that the next run makes again never keep a store from opening.
  apply(database: DatabaseSync, { rows }: { readonly rows: Rows }): void {
    // settings.sqlite declares tables only. A view in it reads tables whose
    // shape changes here, and one that no longer compiles fails the change.
    // Another process that starts at the same time may drop it first.
    const views = database
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'view'")
      .all();
    for (const { name } of views)
      database.exec(
        `DROP VIEW IF EXISTS "${String(name).replaceAll('"', '""')}"`,
      );
    const store = new SqliteDatabase(database);
    store.provision(
      { name: chosenName, statements: chosenTables.statements },
      { rows },
    );
    store.provision(
      { name: rebuiltName, statements: rebuiltTables.statements },
      { rows: 'replace' },
    );
  }
}

function openSettings(path: string): DatabaseSync {
  return open(path, { timeout: writerWaitMs });
}

// Opens settings.sqlite under root, making root, for the host to apply
// Settings.declaration to; the caller disposes it.
export function openSettingsDatabase(root: string): DatabaseSync {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  chmodSync(root, 0o700);
  const path = join(root, 'settings.sqlite');
  const database = openSettings(path);
  try {
    chmodSync(path, 0o600);
  } catch (error) {
    database.close();
    throw error;
  }
  return database;
}

// Why a connector's import failed in a way its sync history in the warehouse
// cannot record: the import never connected, or the history itself could not
// install or record. since: when the first of such failures in a row came.
// cause: what the error means, as the process that caught it saved it as JSON;
// null: the error does not tell.
type ConnectionFailure = {
  readonly error: string;
  readonly since: string;
  readonly cause: string | null;
};

// What the user chose for each connector: the ones whose imports run, and the
// ones that are off, whose rows, checkpoints and folder stay for the day they
// are turned on again. Both in the order they were first set up.
export type SavedSelections = {
  readonly enabled: readonly Selection[];
  readonly disabled: readonly Selection[];
};

// Ends hints for an owner that cannot wait. The process lives until the end
// is done; a listener whose end failed is dead to the next process that sends
// a hint, which removes it.
function end(hints: Hints): void {
  hints[Symbol.asyncDispose]().catch(warn);
}

// The reason a running import stops when the user turns its connector off or
// gives it another selection.
export class ConnectorRemovedError extends Error {
  override name = 'ConnectorRemovedError';

  constructor(connector: string) {
    super(`${connector} was turned off or given another selection`);
  }
}

// signal aborts once what it watches is no longer so. A disposal ends the watch.
type Watched = Disposable & { readonly signal: AbortSignal };

// One host's settings under root: settings.sqlite holds the selections, each
// import's connection failure and what the files beside this one keep; each
// import keeps its locks in its own directory beside it. Each change of what
// status shows sends a hint in its own transaction, but for unloaded, which
// says why it sends none.
export class Settings implements Disposable {
  readonly root: string;
  private readonly settings: DatabaseSync;
  readonly #database: SqliteDatabase;
  // Sends only; each listener has its own.
  readonly #hints: Hints;
  readonly transcription: TranscriptionChoice;
  readonly watchRuns: WatchRuns;
  readonly alerts: AlertSettings;
  readonly causes: FailureCauses;
  readonly progress: PassProgress;
  readonly unloaded: UnloadedConnectors;
  readonly unimported: UnimportedConnectors;
  readonly replaced: ReplacedImports;

  // The tables of settings.sqlite, which the host applies before it opens a
  // Settings on root.
  static readonly declaration = new SettingsDeclaration();

  // Opens the settings the host made under root, and throws
  // SchemaDriftError when a table is missing or another version declared it
  // otherwise.
  constructor(root: string) {
    this.root = root;
    this.settings = openSettings(join(root, 'settings.sqlite'));
    try {
      Settings.declaration.check(this.settings);
    } catch (error) {
      this.settings.close();
      throw error;
    }
    this.#database = new SqliteDatabase(this.settings);
    this.#hints = this.hints(globalThis);
    this.transcription = new TranscriptionChoice(this.#database, this.#hints);
    this.watchRuns = new WatchRuns(this.#database, this.#hints);
    this.alerts = new AlertSettings(this.#database, this.#hints);
    this.causes = new FailureCauses(this.#database, this.#hints);
    this.progress = new PassProgress(this.#database, this.#hints);
    this.unloaded = new UnloadedConnectors(this.#database);
    this.unimported = new UnimportedConnectors(this.#database, this.#hints);
    this.replaced = new ReplacedImports(this.#database, this.#hints);
  }

  // The hints of every process that uses this store, once listen() resolves,
  // for the caller to dispose while the settings are open.
  hints(clock: Clock): Hints {
    return new Hints(this.#database, clock);
  }

  // Tells every process what to read again after a change outside these
  // settings, such as a pass that the sync history recorded or could not. A
  // hint that cannot be sent, as on a full disk, is a warning: a pass
  // publishes its start and end to a diagnostics channel, where a throw ends
  // the process and every import it runs.
  tell(hint: Hint): void {
    try {
      this.#hints.send(hint);
    } catch (error) {
      warn(error);
    }
  }

  // Every saved selection, read at once, so a connector turned on or off
  // meanwhile shows on one side only.
  saved(): SavedSelections {
    const { enabled = [], disabled = [] } = Object.groupBy(
      this.settings
        .prepare(
          'SELECT connector, scope, include_attachments, enabled FROM selections ORDER BY position',
        )
        .all(),
      (row) => (row.enabled === 1 ? 'enabled' : 'disabled'),
    );
    return {
      enabled: enabled.map(parseRow),
      disabled: disabled.map(parseRow),
    };
  }

  // The selections whose imports run.
  enabled(): readonly Selection[] {
    return this.saved().enabled;
  }

  // Saves selections that have no problems, turns their connectors on, and
  // leaves every other connector as it is. The import that a changed selection
  // replaces is saved as such. Its failure is forgotten, and so is one that the
  // new selection had when it was saved before.
  select(
    selections: readonly Selection[],
    { facts }: { facts: (connector: string) => ConnectorFacts },
  ): void {
    const problems = selectionProblems(selections, facts);
    if (problems.length > 0) throw new Error(problems.join('\n'));
    this.#database.transaction(() => {
      const save = this.settings.prepare(
        'INSERT INTO selections (connector, scope, include_attachments, enabled) VALUES (?, ?, ?, 1) ON CONFLICT (connector) DO UPDATE SET scope = excluded.scope, include_attachments = excluded.include_attachments, enabled = 1',
      );
      const forget = this.settings.prepare(
        'DELETE FROM connection_failures WHERE directory = ?',
      );
      for (const selection of selections) {
        const previous = this.#find(selection.connector);
        save.run(...rowValues(selection));
        if (previous === undefined) continue;
        const folders = [importFolder(previous), importFolder(selection)];
        if (folders[0] === folders[1]) continue;
        this.replaced.add(previous, 'new-selection');
        for (const folder of folders) forget.run(folder);
      }
      this.#changed(selections.map(({ connector }) => connector));
    });
  }

  // The selection of a connector, everything when it never had one.
  selection(connector: string): Selection {
    return (
      this.#find(connector) ?? {
        connector,
        scope: {},
        includeAttachments: true,
      }
    );
  }

  // The selection of a connector that is off; it throws of one that is on, whose
  // import would load again what goes.
  kept(connector: string): Selection {
    if (this.enabled().some((selection) => selection.connector === connector))
      throw new Error(
        `${connector} is on, so its data cannot be deleted; run: disable ${connector}`,
      );
    return this.selection(connector);
  }

  // Saves that what a connector loaded must go, one that is off.
  discard(connector: string): void {
    this.#database.transaction(() => {
      this.replaced.add(this.kept(connector), 'deletion');
      this.#changed([connector]);
    });
  }

  #find(connector: string): Selection | undefined {
    const row = this.settings
      .prepare(
        'SELECT connector, scope, include_attachments FROM selections WHERE connector = ?',
      )
      .get(connector);
    return row === undefined ? undefined : parseRow(row);
  }

  // Turns connectors on with the selection each one kept, or with everything
  // when it never had one, and gives those selections.
  enable(connectors: readonly string[]): readonly Selection[] {
    return this.#database.transaction(() => {
      const turnOn = this.settings.prepare(
        'INSERT INTO selections (connector, scope, include_attachments, enabled) VALUES (?, ?, ?, 1) ON CONFLICT (connector) DO UPDATE SET enabled = 1',
      );
      for (const connector of connectors)
        turnOn.run(
          ...rowValues({ connector, scope: {}, includeAttachments: true }),
        );
      this.#changed(connectors);
      return this.enabled().filter(({ connector }) =>
        connectors.includes(connector),
      );
    });
  }

  // Turns connectors off. Each keeps its selection, its import and that
  // import's connection failure, but not the time since when a process missed
  // the connector; one with no selection is off already. Gives the selections
  // kept.
  disable(connectors: readonly string[]): readonly Selection[] {
    return this.#database.transaction(() => {
      const turnOff = this.settings.prepare(
        'UPDATE selections SET enabled = 0 WHERE connector = ?',
      );
      for (const connector of connectors) turnOff.run(connector);
      this.unloaded.forget(connectors);
      this.unimported.forget(connectors);
      this.#changed(connectors);
      return this.saved().disabled.filter(({ connector }) =>
        connectors.includes(connector),
      );
    });
  }

  // Called in the transaction that changes the connectors' rows.
  #changed(connectors: readonly string[]): void {
    this.#hints.send({ kind: 'settings', connectors });
  }

  // Aborts with ConnectorRemovedError once no connector that is on has this
  // import, or once rows of its connector must go, as after a selection that
  // changed and changed back. Every host keeps its Settings open past the end of
  // the import.
  removal(selection: Selection, clock: Clock): Watched {
    const folder = importFolder(selection);
    const enabled = this.settings.prepare(
      'SELECT connector, scope, include_attachments FROM selections WHERE connector = ? AND enabled = 1',
    );
    return this.#while(() => {
      const row = enabled.get(selection.connector);
      if (
        row === undefined ||
        importFolder(parseRow(row)) !== folder ||
        this.replaced.of(selection.connector).length > 0
      )
        throw new ConnectorRemovedError(selection.connector);
    }, clock);
  }

  // Aborts with the error of kept() once the connector is on. A deletion waits
  // with it for the import to stop, which an import that is on again never does.
  off(connector: string, clock: Clock): Watched {
    return this.#while(() => {
      this.kept(connector);
    }, clock);
  }

  // Aborts once holds throws, with that error, which can also be one that kept
  // it from listening or from reading the settings. It asks holds now, again
  // once it listens, since a change before that sends it no hint, and then at
  // each hint of changed settings and each time it may have missed one. An app
  // gives globalThis as clock.
  #while(holds: () => void, clock: Clock): Watched {
    const controller = new AbortController();
    const held = new DisposableStack();
    const stop = (reason: unknown) => {
      if (held.disposed) return;
      held.dispose();
      controller.abort(reason);
    };
    const check = () => {
      if (held.disposed) return;
      try {
        holds();
      } catch (error) {
        stop(error);
      }
    };
    check();
    if (!held.disposed) {
      const hints = held.adopt(this.hints(clock), end);
      hints.on('missed', check);
      hints.on('hint', ({ kind }) => {
        if (kind === 'settings') check();
      });
      hints.listen().then(check, stop);
    }
    return {
      signal: controller.signal,
      [Symbol.dispose]: () => held.dispose(),
    };
  }

  // Where a connector's import lives: one directory per selection, so a pass
  // still writing an earlier selection never touches the current one.
  directory(selection: Selection): string {
    return join(this.root, importFolder(selection));
  }

  connectionFailure(selection: Selection): ConnectionFailure | undefined {
    const row = this.settings
      .prepare(
        'SELECT error, failed_at, cause FROM connection_failures WHERE directory=?',
      )
      .get(importFolder(selection));
    return row === undefined
      ? undefined
      : {
          error: String(row.error),
          since: String(row.failed_at),
          cause: row.cause === null ? null : String(row.cause),
        };
  }

  // A failure after another one keeps the time of the first, and the same one
  // again changes nothing.
  saveConnectionFailure(selection: Selection, error: string) {
    this.#database.transaction(() => {
      const { changes } = this.settings
        .prepare(
          "INSERT INTO connection_failures (directory, error, failed_at) VALUES(?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(directory) DO UPDATE SET error=excluded.error, cause=NULL WHERE error<>excluded.error",
        )
        .run(importFolder(selection), error);
      if (changes > 0) this.#changed([selection.connector]);
    });
  }

  // Says what the connector's saved failure means, when that has this error.
  // Its cause ends with it.
  explainConnectionFailure(
    connector: string,
    error: string,
    cause: string | null,
  ): void {
    this.#database.transaction(() => {
      const selection = this.#find(connector);
      if (selection === undefined) return;
      const { changes } = this.settings
        .prepare(
          'UPDATE connection_failures SET cause = ? WHERE cause IS NOT ? AND error = ? AND directory = ?',
        )
        .run(cause, cause, error, importFolder(selection));
      if (changes > 0) this.#changed([connector]);
    });
  }

  clearConnectionFailure(selection: Selection) {
    this.#database.transaction(() => {
      const { changes } = this.settings
        .prepare('DELETE FROM connection_failures WHERE directory=?')
        .run(importFolder(selection));
      if (changes > 0) this.#changed([selection.connector]);
    });
  }

  [Symbol.dispose]() {
    end(this.#hints);
    this.settings.close();
  }
}
