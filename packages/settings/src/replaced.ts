import type { SqliteDatabase } from '@zukhruf/database/sqlite';
import { SqliteDeclaration } from '@zukhruf/schema-drift/sqlite';

import type { Hints } from './hints.ts';
import { parseRow, rowValues } from './selection-row.ts';
import type { Selection } from './selection.ts';

export const replacedDeclaration = new SqliteDeclaration(
  [
    'CREATE TABLE replaced_imports (position INTEGER PRIMARY KEY, connector TEXT NOT NULL, scope TEXT NOT NULL, include_attachments INTEGER NOT NULL, UNIQUE (connector, scope, include_attachments))',
    "CREATE TABLE imports_begun (connector TEXT PRIMARY KEY, at TEXT NOT NULL, why TEXT NOT NULL CHECK (why IN ('new-selection', 'deletion')))",
  ],
  { name: '@workspace/settings/replaced' },
);

// Why what a connector loaded must go.
export type ClearReason = 'new-selection' | 'deletion';

// The imports whose rows must go before their connectors load again: a new
// selection replaced them, or the user deleted what they loaded. Each stays
// until its rows went, whatever process ends before that. The imports of one
// connector load into the same tables, so none of it runs while one of these
// waits.
export class ReplacedImports {
  readonly #database: SqliteDatabase;
  readonly #hints: Hints;

  constructor(database: SqliteDatabase, hints: Hints) {
    this.#database = database;
    this.#hints = hints;
  }

  of(connector: string): readonly Selection[] {
    return this.#database.connection
      .prepare(
        'SELECT connector, scope, include_attachments FROM replaced_imports WHERE connector = ? ORDER BY position',
      )
      .all(connector)
      .map(parseRow);
  }

  // The connectors with an import whose rows must go, on or off.
  connectors(): readonly string[] {
    return this.#database.connection
      .prepare('SELECT DISTINCT connector FROM replaced_imports')
      .all()
      .map(({ connector }) => String(connector));
  }

  // When the connector's rows were cleared last, or were to be, and why;
  // undefined: never. What it did before says nothing of its import.
  begun(
    connector: string,
  ): { readonly at: string; readonly why: ClearReason } | undefined {
    const row = this.#database.connection
      .prepare('SELECT at, why FROM imports_begun WHERE connector = ?')
      .get(connector);
    return row === undefined
      ? undefined
      : {
          at: String(row.at),
          why: row.why === 'deletion' ? 'deletion' : 'new-selection',
        };
  }

  // Called in the transaction that changes the connector's row, which sends the
  // hint.
  add(selection: Selection, why: ClearReason): void {
    const { connection } = this.#database;
    connection
      .prepare(
        'INSERT INTO replaced_imports (connector, scope, include_attachments) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
      )
      .run(...rowValues(selection));
    connection
      .prepare(
        "INSERT INTO imports_begun VALUES (?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?) ON CONFLICT (connector) DO UPDATE SET at = excluded.at, why = excluded.why",
      )
      .run(selection.connector, why);
  }

  // Called by the process that cleared the import, while it still owns it.
  cleared(selection: Selection): void {
    const { connector } = selection;
    this.#database.transaction(({ connection }) => {
      connection
        .prepare(
          'DELETE FROM replaced_imports WHERE connector = ? AND scope = ? AND include_attachments = ?',
        )
        .run(...rowValues(selection));
      connection
        .prepare(
          "UPDATE imports_begun SET at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE connector = ?",
        )
        .run(connector);
      this.#hints.send({ kind: 'settings', connectors: [connector] });
    });
  }
}
