import type { SqliteDatabase } from '@zukhruf/database/sqlite';
import { SqliteDeclaration } from '@zukhruf/schema-drift/sqlite';

import type { Hints } from './hints.ts';

export const unimportedDeclaration = new SqliteDeclaration(
  [
    'CREATE TABLE unimported_connectors (connector TEXT PRIMARY KEY, since TEXT NOT NULL)',
  ],
  { name: '@workspace/settings/unimported' },
);

// The connectors that are on and that the process that imports, a sync or a
// sync watch, could not load, so nothing imports them. That holds for every
// host, also for one that loaded the connector before its folder went.
export class UnimportedConnectors {
  readonly #database: SqliteDatabase;
  readonly #hints: Hints;

  constructor(database: SqliteDatabase, hints: Hints) {
    this.#database = database;
    this.#hints = hints;
  }

  // Since when nothing imports the connector; undefined: no process that
  // imports missed it.
  since(connector: string): string | undefined {
    const row = this.#database.connection
      .prepare('SELECT since FROM unimported_connectors WHERE connector = ?')
      .get(connector);
    return row === undefined ? undefined : String(row.since);
  }

  // Called by the process that imports when it cannot load the connector. Only
  // the first miss is a change, so a process that hears the hint and misses the
  // connector again sends none. A connector turned off meanwhile keeps no miss.
  missed(connector: string): void {
    this.#database.transaction(({ connection }) => {
      const { changes } = connection
        .prepare(
          "INSERT INTO unimported_connectors SELECT connector, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM selections WHERE connector = ? AND enabled = 1 ON CONFLICT (connector) DO NOTHING",
        )
        .run(connector);
      if (changes > 0) this.#changed(connector);
    });
  }

  // Called by the process that imports, once it loaded the connector and
  // starts its import.
  importing(connector: string): void {
    this.#database.transaction(() => {
      if (this.forget([connector]) > 0) this.#changed(connector);
    });
  }

  // Gives how many of the connectors were missed. It sends no hint: its caller
  // says what changed.
  forget(connectors: readonly string[]): number | bigint {
    return this.#database.connection
      .prepare(
        'DELETE FROM unimported_connectors WHERE connector IN (SELECT value FROM json_each(?))',
      )
      .run(JSON.stringify(connectors)).changes;
  }

  #changed(connector: string): void {
    this.#hints.send({ kind: 'settings', connectors: [connector] });
  }
}
