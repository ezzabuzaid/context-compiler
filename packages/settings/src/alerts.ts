import type { SqliteDatabase } from '@zukhruf/database/sqlite';
import { SqliteDeclaration } from '@zukhruf/schema-drift/sqlite';

import type { Hints } from './hints.ts';

export const alertsDeclaration = new SqliteDeclaration(
  [
    "CREATE TABLE notify_limit (id INTEGER PRIMARY KEY CHECK (id = 1), notify_after TEXT NOT NULL CHECK (notify_after IN ('1h', '6h', '1d', 'never')))",
    "CREATE TABLE snoozed_problems (kind TEXT NOT NULL CHECK (kind IN ('connector', 'permission')), name TEXT NOT NULL, until TEXT NOT NULL, PRIMARY KEY (kind, name))",
  ],
  { name: '@workspace/settings/alerts' },
);

// How long a problem lasts before the user hears of it.
export type NotifyLimit = '1h' | '6h' | '1d' | 'never';

// A connector that fails, or a permission that is missing, by its name.
export type Problem = {
  readonly kind: 'connector' | 'permission';
  readonly name: string;
};

// What the user chose about the notifications of lasting problems.
export class AlertSettings {
  readonly #database: SqliteDatabase;
  readonly #hints: Hints;

  constructor(database: SqliteDatabase, hints: Hints) {
    this.#database = database;
    this.#hints = hints;
  }

  notifyAfter(limit: NotifyLimit): void {
    this.#database.transaction(({ connection }) => {
      connection
        .prepare(
          'INSERT INTO notify_limit VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET notify_after = excluded.notify_after',
        )
        .run(limit);
      this.#hints.send({ kind: 'alerts' });
    });
  }

  snooze({ kind, name }: Problem, until: Date): void {
    this.#database.transaction(({ connection }) => {
      connection
        .prepare(
          'INSERT INTO snoozed_problems VALUES (?, ?, ?) ON CONFLICT (kind, name) DO UPDATE SET until = excluded.until',
        )
        .run(kind, name, until.toISOString());
      this.#hints.send({ kind: 'alerts' });
    });
  }
}
