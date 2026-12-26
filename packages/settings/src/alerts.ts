import type { DatabaseSync } from 'node:sqlite';

import type { SqliteDatabase } from '@zukhruf/database/sqlite';
import { SqliteDeclaration } from '@zukhruf/schema-drift/sqlite';

import type { Hints } from './hints.ts';

export const alertsDeclaration = new SqliteDeclaration(
  [
    "CREATE TABLE notify_limit (id INTEGER PRIMARY KEY CHECK (id = 1), notify_after TEXT NOT NULL CHECK (notify_after IN ('1h', '6h', '1d', 'never')))",
    "CREATE TABLE snoozed_problems (kind TEXT NOT NULL CHECK (kind IN ('connector', 'permission')), name TEXT NOT NULL, until TEXT NOT NULL, PRIMARY KEY (kind, name))",
    "CREATE TABLE raised_alerts (kind TEXT NOT NULL CHECK (kind IN ('connector', 'permission')), name TEXT NOT NULL, since TEXT NOT NULL, PRIMARY KEY (kind, name))",
  ],
  { name: '@workspace/settings/alerts' },
);

// How long a problem lasts before the user hears of it.
export type NotifyLimit = '1h' | '6h' | '1d' | 'never';

const hour = 60 * 60 * 1000;
const limits: Readonly<Record<NotifyLimit, number>> = {
  '1h': hour,
  '6h': 6 * hour,
  '1d': 24 * hour,
  never: Number.POSITIVE_INFINITY,
};

function isNotifyLimit(value: unknown): value is NotifyLimit {
  return typeof value === 'string' && Object.hasOwn(limits, value);
}

// A connector that fails, or a permission that is missing, by its name.
export type Problem = {
  readonly kind: 'connector' | 'permission';
  readonly name: string;
};

type DatedProblem = Problem & { readonly since: string };

// Whether the user is to hear of a problem now. The limit gives a connector
// time to recover by itself; a missing permission waits for the user alone, so
// it is due at once.
function isDue(
  { kind, since }: DatedProblem,
  limit: NotifyLimit,
  now: Date,
): boolean {
  switch (kind) {
    case 'permission':
      return limit !== 'never';
    case 'connector':
      return now.getTime() - Date.parse(since) >= limits[limit];
  }
}

function parseAlert({
  kind,
  name,
  since,
}: Record<string, unknown>): DatedProblem {
  if (kind !== 'connector' && kind !== 'permission')
    throw new TypeError(`Invalid stored alert of a ${String(kind)}`);
  return { kind, name: String(name), since: String(since) };
}

// What the user chose about the notifications of problems, and the alerts
// raised by it. An alert stays raised until its problem ends, the user snoozes
// it or the limit does not cover it any more, so a new start of any process
// raises none again.
export class AlertSettings {
  readonly #database: SqliteDatabase;
  readonly #hints: Hints;

  constructor(database: SqliteDatabase, hints: Hints) {
    this.#database = database;
    this.#hints = hints;
  }

  limit(): NotifyLimit {
    const row = this.#database.connection
      .prepare('SELECT notify_after FROM notify_limit WHERE id = 1')
      .get();
    if (row === undefined) return '6h';
    if (!isNotifyLimit(row.notify_after))
      throw new TypeError('Invalid stored notify limit');
    return row.notify_after;
  }

  // The alerts raised now, the oldest problem first.
  raised(): readonly DatedProblem[] {
    return this.#database.connection
      .prepare(
        'SELECT kind, name, since FROM raised_alerts ORDER BY since, kind, name',
      )
      .all()
      .map(parseAlert);
  }

  // Clears each alert that the new limit does not cover. One that only the new
  // limit covers is raised by the next compare, which knows the problems.
  notifyAfter(limit: NotifyLimit, now: Date): void {
    this.#database.transaction(({ connection }) => {
      connection
        .prepare(
          'INSERT INTO notify_limit VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET notify_after = excluded.notify_after',
        )
        .run(limit);
      clearOthers(
        connection,
        this.raised().filter((alert) => isDue(alert, limit, now)),
      );
      this.#hints.send({ kind: 'alerts' });
    });
  }

  // Clears the alert of the problem until a compare after until.
  snooze({ kind, name }: Problem, until: Date): void {
    this.#database.transaction(({ connection }) => {
      connection
        .prepare(
          'INSERT INTO snoozed_problems VALUES (?, ?, ?) ON CONFLICT (kind, name) DO UPDATE SET until = excluded.until',
        )
        .run(kind, name, until.toISOString());
      connection
        .prepare('DELETE FROM raised_alerts WHERE kind = ? AND name = ?')
        .run(kind, name);
      this.#hints.send({ kind: 'alerts' });
    });
  }

  // Clears each alert whose problem ended, and raises one for each problem that
  // is due, not snoozed and not raised yet. problems: all that there are now. A
  // raised alert keeps the since it was raised with, because the since of a
  // problem moves while it lasts, as when the first of two failures recovers.
  // The limit and the snoozes are read in the transaction that writes, so a
  // choice made while the caller read the problems counts. The same alerts
  // again send no hint.
  compare(problems: readonly DatedProblem[], now: Date): void {
    this.#database.transaction(({ connection }) => {
      connection
        .prepare('DELETE FROM snoozed_problems WHERE until <= ?')
        .run(now.toISOString());
      const cleared = clearOthers(connection, problems);
      const limit = this.limit();
      const due = problems.filter((problem) => isDue(problem, limit, now));
      const { changes: raised } = connection
        .prepare(
          "INSERT INTO raised_alerts SELECT value->>'kind', value->>'name', value->>'since' FROM json_each(?) WHERE (value->>'kind', value->>'name') NOT IN (SELECT kind, name FROM snoozed_problems) ON CONFLICT (kind, name) DO NOTHING",
        )
        .run(JSON.stringify(due));
      if (cleared || raised > 0) this.#hints.send({ kind: 'alerts' });
    });
  }
}

// Clears each alert that is of none of these problems, and says whether there
// was one.
function clearOthers(
  connection: DatabaseSync,
  problems: readonly Problem[],
): boolean {
  const { changes } = connection
    .prepare(
      "DELETE FROM raised_alerts WHERE (kind, name) NOT IN (SELECT value->>'kind', value->>'name' FROM json_each(?))",
    )
    .run(JSON.stringify(problems));
  return changes > 0;
}
