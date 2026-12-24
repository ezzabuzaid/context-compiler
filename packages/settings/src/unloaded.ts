import type { SqliteDatabase } from '@zukhruf/database/sqlite';
import { SqliteDeclaration } from '@zukhruf/schema-drift/sqlite';

export const unloadedDeclaration = new SqliteDeclaration(
  [
    'CREATE TABLE unloaded_connectors (connector TEXT PRIMARY KEY, since TEXT NOT NULL)',
  ],
  { name: '@workspace/settings/unloaded' },
);

// The connectors that are on and that a read of the status could not load, such
// as one whose folder is gone. Nobody knows when a folder went, so the time
// counts from the first process that missed it. It says nothing of the import,
// which UnimportedConnectors tells. No change sends a hint: each host knows by
// its own load whether it has a connector, and two hosts of which only one
// loads it would answer the hints of each other without end.
export class UnloadedConnectors {
  readonly #database: SqliteDatabase;

  constructor(database: SqliteDatabase) {
    this.#database = database;
  }

  // Called by a host that does not load the connector; gives since when.
  missed(connector: string): string {
    return this.#database.transaction(({ connection }) => {
      connection
        .prepare(
          "INSERT INTO unloaded_connectors VALUES (?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) ON CONFLICT (connector) DO NOTHING",
        )
        .run(connector);
      const row = connection
        .prepare('SELECT since FROM unloaded_connectors WHERE connector = ?')
        .get(connector);
      return String(row?.since);
    });
  }

  // Called once a host loaded these connectors or the user turned them off, so
  // the next miss of one counts from its own time.
  forget(connectors: readonly string[]): void {
    this.#database.connection
      .prepare(
        'DELETE FROM unloaded_connectors WHERE connector IN (SELECT value FROM json_each(?))',
      )
      .run(JSON.stringify(connectors));
  }
}
