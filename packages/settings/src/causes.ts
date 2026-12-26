import type { SqliteDatabase } from '@zukhruf/database/sqlite';
import { SqliteDeclaration } from '@zukhruf/schema-drift/sqlite';

import type { Hints } from './hints.ts';

// pass_causes has a row for each error of a connection: a failure with no pass can
// be of one stream only, such as a failed change signal, and elt does not say of
// which (elt #11238). So a row stays until a pass that started after the failure
// reads every stream of the connection, and until then can outlive its failure.
// That explains nothing wrong, since a cause is read only for a failure with its
// error.
export const causesDeclaration = new SqliteDeclaration(
  [
    'CREATE TABLE stream_causes (connector TEXT NOT NULL, connection TEXT NOT NULL, stream TEXT NOT NULL, error TEXT, cause TEXT NOT NULL, PRIMARY KEY (connection, stream))',
    'CREATE TABLE pass_causes (connector TEXT NOT NULL, connection TEXT NOT NULL, error TEXT NOT NULL, cause TEXT NOT NULL, PRIMARY KEY (connection, error))',
    'CREATE TABLE unrecorded_failures (connector TEXT PRIMARY KEY, error TEXT NOT NULL)',
  ],
  { name: '@workspace/settings/causes' },
);

// What an error means, such as a missing permission, as the process that caught
// it saved it as JSON: the sync history keeps only the text. error: that text,
// so that a cause never explains another error.
type Explained = { readonly error: string; readonly cause: string };

// error null: the stream ended with none, and the cause says why it does not
// count as loaded, as when its pass could not reach the site.
type ExplainedEnd = { readonly error: string | null; readonly cause: string };

type SavedCauses = {
  readonly streams: readonly (ExplainedEnd & {
    readonly connection: string;
    readonly stream: string;
  })[];
  readonly passes: readonly (Explained & { readonly connection: string })[];
};

type Statement = readonly [sql: string, ...values: readonly (string | null)[]];

// What the newest end of each stream means, and the failures of each connection
// that gave no pass. An end with nothing to explain has no row. Beside them,
// with which error the newest import of each connector failed, when no pass of
// it says so.
export class FailureCauses {
  readonly #database: SqliteDatabase;
  readonly #hints: Hints;

  constructor(database: SqliteDatabase, hints: Hints) {
    this.#database = database;
    this.#hints = hints;
  }

  of(connector: string): SavedCauses {
    const { connection } = this.#database;
    return {
      streams: connection
        .prepare(
          'SELECT connection, stream, error, cause FROM stream_causes WHERE connector = ?',
        )
        .all(connector)
        .map((row) => ({
          connection: String(row.connection),
          stream: String(row.stream),
          error: row.error === null ? null : String(row.error),
          cause: String(row.cause),
        })),
      passes: connection
        .prepare(
          'SELECT connection, error, cause FROM pass_causes WHERE connector = ?',
        )
        .all(connector)
        .map((row) => ({
          connection: String(row.connection),
          error: String(row.error),
          cause: String(row.cause),
        })),
    };
  }

  // The errors of the connection's failures with no pass that have a cause.
  passErrors(connection: string): readonly string[] {
    return this.#database.connection
      .prepare('SELECT error FROM pass_causes WHERE connection = ?')
      .all(connection)
      .map(({ error }) => String(error));
  }

  // The error with which the connector's newest import failed without a pass that
  // the sync history recorded, such as that of its claim file; undefined: a pass
  // ended since, or none failed so.
  unrecorded(connector: string): string | undefined {
    const row = this.#database.connection
      .prepare('SELECT error FROM unrecorded_failures WHERE connector = ?')
      .get(connector);
    return row === undefined ? undefined : String(row.error);
  }

  // An import of the connector failed with this error, which no pass has. It
  // sends no hint, since no status shows it: only the next sync asks for it.
  importFailed(connector: string, error: string): void {
    this.#database.connection
      .prepare(
        'INSERT INTO unrecorded_failures VALUES (?, ?) ON CONFLICT (connector) DO UPDATE SET error = excluded.error',
      )
      .run(connector, error);
  }

  // A pass of the connection ended. streams: each that it read to its end; one
  // that a stop cancelled keeps the end before. settled: the errors of the
  // connection's failures with no pass that, as this pass shows, stand no more.
  passEnded(
    connector: string,
    connection: string,
    {
      streams,
      settled,
    }: {
      readonly streams: readonly {
        readonly stream: string;
        readonly explained: ExplainedEnd | null;
      }[];
      readonly settled: readonly string[];
    },
  ): void {
    this.#change(connector, [
      ...settled.map((error): Statement => [
        'DELETE FROM pass_causes WHERE connection = ? AND error = ?',
        connection,
        error,
      ]),
      ...streams.map(({ stream, explained }): Statement =>
        explained === null
          ? [
              'DELETE FROM stream_causes WHERE connection = ? AND stream = ?',
              connection,
              stream,
            ]
          : [
              'INSERT INTO stream_causes VALUES (?, ?, ?, ?, ?) ON CONFLICT (connection, stream) DO UPDATE SET error = excluded.error, cause = excluded.cause WHERE error IS NOT excluded.error OR cause <> excluded.cause',
              connector,
              connection,
              stream,
              explained.error,
              explained.cause,
            ],
      ),
    ]);
  }

  // The connection failed with this error and gave no pass. cause null: the error
  // does not tell what it means.
  passFailed(
    connector: string,
    connection: string,
    error: string,
    cause: string | null,
  ): void {
    this.#change(connector, [
      cause === null
        ? [
            'DELETE FROM pass_causes WHERE connection = ? AND error = ?',
            connection,
            error,
          ]
        : [
            'INSERT INTO pass_causes VALUES (?, ?, ?, ?) ON CONFLICT (connection, error) DO UPDATE SET cause = excluded.cause WHERE cause <> excluded.cause',
            connector,
            connection,
            error,
            cause,
          ],
    ]);
  }

  // What the end of a pass changes. Statements that change no row send no hint.
  #change(connector: string, statements: readonly Statement[]): void {
    this.#database.transaction(({ connection }) => {
      connection
        .prepare('DELETE FROM unrecorded_failures WHERE connector = ?')
        .run(connector);
      const changes = statements.map(
        ([sql, ...values]) => connection.prepare(sql).run(...values).changes,
      );
      if (changes.some((rows) => rows > 0))
        this.#hints.send({ kind: 'pass', connector });
    });
  }
}
