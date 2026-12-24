import type { SqliteDatabase } from '@zukhruf/database/sqlite';
import { SqliteDeclaration } from '@zukhruf/schema-drift/sqlite';

export const causesDeclaration = new SqliteDeclaration(
  [
    'CREATE TABLE failure_causes (connector TEXT NOT NULL, error TEXT NOT NULL, cause TEXT NOT NULL, PRIMARY KEY (connector, error))',
  ],
  { name: '@workspace/settings/causes' },
);

// What the text of a connector's error means, such as a missing permission, as
// the process that caught the error saved it as JSON: the sync history keeps
// only the text. It is keyed by that text, so it never explains another error.
export class FailureCauses {
  readonly #database: SqliteDatabase;

  constructor(database: SqliteDatabase) {
    this.#database = database;
  }

  // The causes of a connector's errors, by the text of each error.
  of(connector: string): ReadonlyMap<string, string> {
    return new Map(
      this.#database.connection
        .prepare('SELECT error, cause FROM failure_causes WHERE connector = ?')
        .all(connector)
        .map(({ error, cause }) => [String(error), String(cause)]),
    );
  }
}
