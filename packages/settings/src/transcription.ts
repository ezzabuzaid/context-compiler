import type { SqliteDatabase } from '@zukhruf/database/sqlite';
import { SqliteDeclaration } from '@zukhruf/schema-drift/sqlite';

import type { Hints } from './hints.ts';

export const transcriptionDeclaration = new SqliteDeclaration(
  [
    'CREATE TABLE transcription (id INTEGER PRIMARY KEY CHECK (id = 1), model TEXT NOT NULL)',
  ],
  { name: '@workspace/settings/transcription' },
);

// The transcription model the user chose, by its id (its store and its id in
// that store): the hosts find it on whichever Mac reads the store.
export class TranscriptionChoice {
  readonly #database: SqliteDatabase;
  readonly #hints: Hints;

  constructor(database: SqliteDatabase, hints: Hints) {
    this.#database = database;
    this.#hints = hints;
  }

  model(): string | null {
    const row = this.#database.connection
      .prepare('SELECT model FROM transcription WHERE id = 1')
      .get();
    if (row === undefined) return null;
    if (typeof row.model !== 'string')
      throw new TypeError('Invalid stored transcription model');
    return row.model;
  }

  choose(model: string | null): void {
    this.#database.transaction(({ connection }) => {
      if (model === null) connection.exec('DELETE FROM transcription');
      else
        connection
          .prepare(
            'INSERT INTO transcription VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET model = excluded.model',
          )
          .run(model);
      this.#hints.send({ kind: 'setup' });
    });
  }
}
