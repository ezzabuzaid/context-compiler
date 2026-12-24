import { hash } from 'node:crypto';
import { chmodSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

import type { Clock } from '@zukhruf/async';
import { SqliteDatabase } from '@zukhruf/database/sqlite';
import { SqliteDeclaration } from '@zukhruf/schema-drift/sqlite';
import { open } from '@zukhruf/sqlite-open';

import type { ImportScope } from '@eltjs/source-apple-macos/import-scope';

import { Hints, warn } from './hints.ts';
import {
  type ConnectorFacts,
  type Selection,
  selectionProblems,
} from './selection.ts';

// How long a connection waits out another process writing the settings.
const writerWaitMs = 30_000;

// The tables of settings.sqlite. The host applies them as Settings.declaration
// and chooses what a changed declaration does with their rows; a Settings
// only checks them (#6879). A selection and a failure name their import by
// its folder relative to the root, so a store moved to another folder still
// names its imports. A connector that is off keeps its row, with enabled 0;
// the default turns on each selection that an earlier declaration saved,
// which held only connectors that were on.
const settingsTables = new SqliteDeclaration(
  [
    'CREATE TABLE selections (position INTEGER PRIMARY KEY, connector TEXT NOT NULL UNIQUE, scope TEXT NOT NULL, include_attachments INTEGER NOT NULL, directory TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)))',
    'CREATE TABLE connection_failures (directory TEXT PRIMARY KEY, error TEXT NOT NULL, failed_at TEXT NOT NULL)',
    'CREATE TABLE transcription (id INTEGER PRIMARY KEY CHECK (id = 1), model TEXT NOT NULL)',
  ],
  { name: '@workspace/settings/settings' },
);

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

// An import's folder in its connector's folder is named by the first hex
// digits of the SHA-256 of its selection.
const keyDigits = 16;
const importKey = new RegExp(`^[0-9a-f]{${keyDigits}}$`);

function importFolder(selection: Selection): string {
  const key = hash(
    'sha256',
    JSON.stringify([selection.scope, selection.includeAttachments]),
  ).slice(0, keyDigits);
  return join(selection.connector, key);
}

// The values of a selection's row: connector, scope, include_attachments and
// directory.
function rowValues(selection: Selection): [string, string, number, string] {
  return [
    selection.connector,
    JSON.stringify(selection.scope),
    selection.includeAttachments ? 1 : 0,
    importFolder(selection),
  ];
}

// Why a connector's import failed in a way its sync history in the warehouse
// cannot record: the import never connected, or the history itself could not
// install or record.
type ConnectionFailure = {
  error: string;
  failedAt: string;
};

// What the user chose for each connector: the ones whose imports run, and the
// ones that are off, whose rows, checkpoints and folder stay for the day they
// are turned on again. Both in the order they were first set up.
export type SavedSelections = {
  readonly enabled: readonly Selection[];
  readonly disabled: readonly Selection[];
};

function isIds(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((id) => typeof id === 'string');
}

function isImportScope(value: unknown): value is ImportScope {
  return (
    typeof value === 'object' &&
    value !== null &&
    (!('accountIds' in value) || isIds(value.accountIds)) &&
    (!('collectionIds' in value) || isIds(value.collectionIds)) &&
    (!('startAt' in value) || typeof value.startAt === 'string') &&
    (!('endAt' in value) || typeof value.endAt === 'string')
  );
}

function parseScope(text: string): ImportScope {
  const scope: unknown = JSON.parse(text);
  if (!isImportScope(scope)) throw new TypeError('Invalid stored scope');
  return scope;
}

function parseRow(row: Record<string, unknown>): Selection {
  return {
    connector: String(row.connector),
    scope: parseScope(String(row.scope)),
    includeAttachments: row.include_attachments === 1,
  };
}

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

// One host's settings under root: settings.sqlite holds the selections and each
// import's connection failure; each import keeps its locks in its own
// directory beside it. Each change of what status shows of a connector sends a
// hint in its own transaction.
export class Settings implements Disposable {
  readonly root: string;
  private readonly settings: DatabaseSync;
  readonly #database: SqliteDatabase;
  // Sends only; each listener has its own.
  readonly #hints: Hints;

  // The tables of settings.sqlite, which the host applies with the rows it
  // chooses before it opens a Settings on root.
  static readonly declaration = settingsTables;

  // Opens the settings the host made under root, and throws
  // SchemaDriftError when a table is missing or another version declared it
  // otherwise.
  constructor(root: string) {
    this.root = root;
    this.settings = openSettings(join(root, 'settings.sqlite'));
    try {
      settingsTables.check(this.settings);
    } catch (error) {
      this.settings.close();
      throw error;
    }
    this.#database = new SqliteDatabase(this.settings);
    this.#hints = this.hints(globalThis);
  }

  // The hints of every process that uses this store, once listen() resolves,
  // for the caller to dispose while the settings are open.
  hints(clock: Clock): Hints {
    return new Hints(this.#database, clock);
  }

  // Tells every process that a pass of the connector started or ended, once
  // the sync history recorded it or could not. A hint that cannot be sent, as
  // on a full disk, is a warning: a pass publishes its start and end to a
  // diagnostics channel, where a throw ends the process and every import it
  // runs.
  passChanged(connector: string): void {
    try {
      this.#hints.send({ kind: 'pass', connector });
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

  // The transcription model the user chose, by its id (its store and its id
  // in that store): the hosts find it on whichever Mac reads the store.
  transcription(): string | null {
    const row = this.settings
      .prepare('SELECT model FROM transcription WHERE id = 1')
      .get();
    if (row === undefined) return null;
    if (typeof row.model !== 'string')
      throw new TypeError('Invalid stored transcription model');
    return row.model;
  }

  setTranscription(model: string | null): void {
    if (model === null) this.settings.exec('DELETE FROM transcription');
    else
      this.settings
        .prepare(
          'INSERT INTO transcription VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET model = excluded.model',
        )
        .run(model);
  }

  // Saves selections that have no problems, turns their connectors on, and
  // leaves every other connector as it is. The import each one replaces is
  // left stale and its failure forgotten.
  select(
    selections: readonly Selection[],
    { facts }: { facts: (connector: string) => ConnectorFacts },
  ): void {
    const problems = selectionProblems(selections, facts);
    if (problems.length > 0) throw new Error(problems.join('\n'));
    this.#database.transaction(() => {
      const save = this.settings.prepare(
        'INSERT INTO selections (connector, scope, include_attachments, directory, enabled) VALUES (?, ?, ?, ?, 1) ON CONFLICT (connector) DO UPDATE SET scope = excluded.scope, include_attachments = excluded.include_attachments, directory = excluded.directory, enabled = 1',
      );
      for (const selection of selections) save.run(...rowValues(selection));
      this.settings.exec(
        'DELETE FROM connection_failures WHERE directory NOT IN (SELECT directory FROM selections)',
      );
      this.#changed(selections.map(({ connector }) => connector));
    });
  }

  // Turns connectors on with the selection each one kept, or with everything
  // when it never had one, and gives those selections.
  enable(connectors: readonly string[]): readonly Selection[] {
    return this.#database.transaction(() => {
      const turnOn = this.settings.prepare(
        'INSERT INTO selections (connector, scope, include_attachments, directory, enabled) VALUES (?, ?, ?, ?, 1) ON CONFLICT (connector) DO UPDATE SET enabled = 1',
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
  // import's connection failure; one with no selection is off already. Gives
  // the selections kept.
  disable(connectors: readonly string[]): readonly Selection[] {
    return this.#database.transaction(() => {
      const turnOff = this.settings.prepare(
        'UPDATE selections SET enabled = 0 WHERE connector = ?',
      );
      for (const connector of connectors) turnOff.run(connector);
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

  // Every import directory but the saved one of each connector, on or off: a
  // connector that is off resumes the import it kept. A host removes each once
  // no pass runs it, since a pass keeps its locks inside. Only a folder named
  // as importFolder names one is an import: the hosts' single flight keeps its
  // key locks in a folder of root too, and removing one while a process uses
  // root lets a second leader run the same key.
  staleImports(): string[] {
    const { enabled, disabled } = this.saved();
    const kept = new Set(
      [...enabled, ...disabled].map((selection) => this.directory(selection)),
    );
    return readdirSync(this.root, { withFileTypes: true })
      .filter((connector) => connector.isDirectory())
      .flatMap((connector) =>
        readdirSync(join(this.root, connector.name))
          .filter((entry) => importKey.test(entry))
          .map((entry) => join(this.root, connector.name, entry)),
      )
      .filter((directory) => !kept.has(directory));
  }

  // Aborts with ConnectorRemovedError once no connector that is on has this
  // import, or with the error that kept it from listening or from reading the
  // selection. It reads the selection now, again once it listens, since a
  // change before that sends it no hint, and then at each hint of changed
  // settings and each time it may have missed one. An app gives globalThis as
  // clock. Every host keeps its Settings open past the end of the import.
  removal(
    selection: Selection,
    clock: Clock,
  ): Disposable & { readonly signal: AbortSignal } {
    const folder = importFolder(selection);
    const selected = this.settings.prepare(
      'SELECT 1 FROM selections WHERE directory = ? AND enabled = 1',
    );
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
        if (selected.get(folder) === undefined)
          stop(new ConnectorRemovedError(selection.connector));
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
        'SELECT error, failed_at FROM connection_failures WHERE directory=?',
      )
      .get(importFolder(selection));
    return row === undefined
      ? undefined
      : {
          error: String(row.error),
          failedAt: String(row.failed_at),
        };
  }

  saveConnectionFailure(selection: Selection, error: string) {
    this.#database.transaction(() => {
      this.settings
        .prepare(
          "INSERT INTO connection_failures (directory, error, failed_at) VALUES(?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(directory) DO UPDATE SET error=excluded.error, failed_at=excluded.failed_at",
        )
        .run(importFolder(selection), error);
      this.#changed([selection.connector]);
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
