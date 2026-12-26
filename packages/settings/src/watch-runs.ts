import type { SqliteDatabase } from '@zukhruf/database/sqlite';
import { SqliteDeclaration } from '@zukhruf/schema-drift/sqlite';

import type { Hints } from './hints.ts';

export const watchRunsDeclaration = new SqliteDeclaration(
  [
    "CREATE TABLE watch_run (id INTEGER PRIMARY KEY CHECK (id = 1), pid INTEGER NOT NULL, started_at TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('starting', 'retrying', 'crashing', 'healthy')), failing_since TEXT, CHECK ((kind IN ('retrying', 'crashing')) = (failing_since IS NOT NULL)))",
  ],
  { name: '@workspace/settings/watch-runs' },
);

// Which process a run is, and when it started.
type Run = { readonly pid: number; readonly startedAt: string };

type Health =
  // No failed start is known right before it.
  | { readonly kind: 'starting' }
  // The one start before it failed, or, crashing, two or more in a row did.
  // failingSince: the first of them.
  | { readonly kind: 'retrying' | 'crashing'; readonly failingSince: string }
  // A pass of it ended and was not stopped, or it found no connector to watch
  // or no warehouse to reach.
  | { readonly kind: 'healthy' };

type WatchRun = Run & Health;

// The health of a new run after this one, which failed unless it was healthy;
// undefined: none is known.
function after(before: WatchRun | undefined): Health {
  switch (before?.kind) {
    case undefined:
    case 'healthy':
      return { kind: 'starting' };
    case 'starting':
      return { kind: 'retrying', failingSince: before.startedAt };
    case 'retrying':
    case 'crashing':
      return { kind: 'crashing', failingSince: before.failingSince };
  }
}

function parseRun(row: Record<string, unknown>): WatchRun {
  const { kind } = row;
  const run = { pid: Number(row.pid), startedAt: String(row.started_at) };
  switch (kind) {
    case 'starting':
    case 'healthy':
      return { ...run, kind };
    case 'retrying':
    case 'crashing':
      return { ...run, kind, failingSince: String(row.failing_since) };
    default:
      throw new TypeError(`Invalid stored run ${String(kind)}`);
  }
}

// The newest run of the background watch, as that run records itself, since
// launchd tells no time of it.
export class WatchRuns {
  readonly #database: SqliteDatabase;
  readonly #hints: Hints;

  constructor(database: SqliteDatabase, hints: Hints) {
    this.#database = database;
    this.#hints = hints;
  }

  newest(): WatchRun | undefined {
    const row = this.#database.connection
      .prepare(
        'SELECT pid, started_at, kind, failing_since FROM watch_run WHERE id = 1',
      )
      .get();
    return row === undefined ? undefined : parseRun(row);
  }

  // The run began. The one before it counts as failed unless it proved healthy:
  // only launchd knows, and a run that dies before launchd answered would
  // otherwise lose the failures before it.
  started(run: Run): void {
    this.#database.transaction(() => {
      this.#begin(run);
    });
  }

  // launchd told how the run before this one ended. A run that proved healthy
  // meanwhile stays so, and one whose start could not be recorded starts here.
  judged(run: Run, { failed }: { readonly failed: boolean }): void {
    this.#database.transaction(() => {
      if (this.#recorded(run) === undefined) this.#begin(run);
      if (!failed && this.newest()?.kind !== 'healthy')
        this.#save({ ...run, kind: 'starting' });
    });
  }

  // The run does its work. That changes what status shows only after failed
  // starts, or when the start of the run could not be recorded.
  healthy(run: Run): void {
    this.#database.transaction(() => {
      const row = this.#recorded(run);
      this.#save({ ...run, kind: 'healthy' });
      if (row === undefined || row.kind === 'crashing')
        this.#hints.send({ kind: 'run' });
    });
  }

  // The user had the job run again, as this process, which may not have
  // recorded itself yet. The failed starts count from it.
  restarted(pid: number): void {
    this.#database.transaction(({ connection }) => {
      const run = this.newest();
      if (run?.pid === pid)
        this.#save({ pid, startedAt: run.startedAt, kind: 'starting' });
      else connection.exec('DELETE FROM watch_run');
      this.#hints.send({ kind: 'background' });
    });
  }

  // The user stopped the job. The next start has none before it.
  stopped(): void {
    this.#database.transaction(({ connection }) => {
      connection.exec('DELETE FROM watch_run');
      this.#hints.send({ kind: 'background' });
    });
  }

  // Forgets a run that began before this time, as one of a job since replaced.
  forgetBefore(time: Date): void {
    this.#database.connection
      .prepare('DELETE FROM watch_run WHERE started_at < ?')
      .run(time.toISOString());
  }

  #begin(run: Run): void {
    this.#save({ ...run, ...after(this.newest()) });
    this.#hints.send({ kind: 'run' });
  }

  // The row, when it is this run's.
  #recorded(run: Run): WatchRun | undefined {
    const newest = this.newest();
    return newest?.pid === run.pid && newest.startedAt === run.startedAt
      ? newest
      : undefined;
  }

  #save(run: WatchRun): void {
    this.#database.connection
      .prepare(
        'REPLACE INTO watch_run (id, pid, started_at, kind, failing_since) VALUES (1, ?, ?, ?, ?)',
      )
      .run(
        run.pid,
        run.startedAt,
        run.kind,
        'failingSince' in run ? run.failingSince : null,
      );
  }
}
