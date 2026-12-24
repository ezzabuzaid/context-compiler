import type { SqliteDatabase } from '@zukhruf/database/sqlite';
import { SqliteDeclaration } from '@zukhruf/schema-drift/sqlite';

import type { Hints } from './hints.ts';

export const watchRunsDeclaration = new SqliteDeclaration(
  [
    'CREATE TABLE watch_run (id INTEGER PRIMARY KEY CHECK (id = 1), pid INTEGER NOT NULL, started_at TEXT NOT NULL)',
  ],
  { name: '@workspace/settings/watch-runs' },
);

// The newest run of the background watch, as that run records itself, since
// launchd tells no time of it.
export class WatchRuns {
  readonly #database: SqliteDatabase;
  readonly #hints: Hints;

  constructor(database: SqliteDatabase, hints: Hints) {
    this.#database = database;
    this.#hints = hints;
  }

  started(pid: number, at: Date): void {
    this.#database.transaction(({ connection }) => {
      connection
        .prepare(
          'INSERT INTO watch_run VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET pid = excluded.pid, started_at = excluded.started_at',
        )
        .run(pid, at.toISOString());
      this.#hints.send({ kind: 'background' });
    });
  }
}
