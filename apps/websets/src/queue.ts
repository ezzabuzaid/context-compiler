import { join } from 'node:path';

import { open } from '@zukhruf/sqlite-open';
import { SqliteJobQueue } from '@zukhruf/sqlite-queue';

import directory from './directory.ts';

const path = join(directory, 'jobs.sqlite');

// The searches of the datasets, sent when a dataset is made, and the runs
// of the monitors, sent on their crons: pg-boss's queue on a SQLite file, so
// a job that a stop interrupted runs after the next start.
export default new SqliteJobQueue({ path });

// Makes the queue's tables in jobs.sqlite, and those of its notifier; the
// app calls it before the queue starts, since start() only checks them
// (#7007). A job waiting in the file is work the app was asked to do, so a
// changed declaration keeps the rows.
export function install(): void {
  using database = open(path);
  SqliteJobQueue.install(database, { rows: 'keep' });
}

// The queue of the searches; a job's data names its dataset.
export const searches = 'search';

// The queue of the monitors' runs; a job's data names its monitor.
export const monitors = 'monitor';
