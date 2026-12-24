import type { SqliteDatabase } from '@zukhruf/database/sqlite';
import { SqliteDeclaration } from '@zukhruf/schema-drift/sqlite';

import type { Hints } from './hints.ts';
import { isStrings } from './strings.ts';

export const progressDeclaration = new SqliteDeclaration(
  [
    'CREATE TABLE pass_phases (connector TEXT PRIMARY KEY, pass_started_at TEXT NOT NULL, done TEXT NOT NULL, now TEXT NOT NULL, later TEXT NOT NULL)',
  ],
  { name: '@workspace/settings/progress' },
);

// The parts of one pass, each in a person's words: those that ended, the one
// that runs, and those that follow, in their order.
export type PassPhases = {
  // The start of that pass as the sync history has it, which tells the pass
  // from the one before.
  readonly passStartedAt: Date;
  readonly done: readonly string[];
  readonly now: string;
  readonly later: readonly string[];
};

// The phase of each connector's pass, as the process that runs the pass saves
// it. A pass that ended or died leaves its row, so a row tells of a pass only
// while the history says that this very pass runs.
export class PassProgress {
  readonly #database: SqliteDatabase;
  readonly #hints: Hints;

  constructor(database: SqliteDatabase, hints: Hints) {
    this.#database = database;
    this.#hints = hints;
  }

  of(connector: string): PassPhases | undefined {
    const row = this.#database.connection
      .prepare(
        'SELECT pass_started_at, done, now, later FROM pass_phases WHERE connector = ?',
      )
      .get(connector);
    return row === undefined
      ? undefined
      : {
          passStartedAt: new Date(String(row.pass_started_at)),
          done: parsePhases(row.done),
          now: String(row.now),
          later: parsePhases(row.later),
        };
  }

  save(
    connector: string,
    { passStartedAt, done, now, later }: PassPhases,
  ): void {
    this.#database.transaction(({ connection }) => {
      connection
        .prepare(
          'INSERT INTO pass_phases VALUES (?, ?, ?, ?, ?) ON CONFLICT (connector) DO UPDATE SET pass_started_at = excluded.pass_started_at, done = excluded.done, now = excluded.now, later = excluded.later',
        )
        .run(
          connector,
          passStartedAt.toISOString(),
          JSON.stringify(done),
          now,
          JSON.stringify(later),
        );
      this.#hints.send({ kind: 'progress', connector });
    });
  }
}

function parsePhases(text: unknown): readonly string[] {
  const phases: unknown = JSON.parse(String(text));
  if (!isStrings(phases)) throw new TypeError('Invalid stored phases');
  return phases;
}
