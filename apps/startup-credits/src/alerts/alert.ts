import type { SQLTagStore } from 'node:sqlite';

import {
  MemorySnapshotIndex,
  type SnapshotChange,
  type SnapshotChanges,
  SnapshotDifferential,
  type SnapshotDifferentialOptions,
} from '@zukhruf/snapshot-differential';

// Rows of a table that the first pass makes, and none before it.
export function rows(read: () => Record<string, unknown>[]) {
  try {
    return read();
  } catch (error) {
    if (Error.isError(error) && /^no such table/u.test(error.message))
      return [];
    throw error;
  }
}

// A record that is new, or a record whose key the alert read before with
// other values.
export type Change<Data> = Extract<
  SnapshotChange<Data, SnapshotChanges>,
  { readonly type: 'insert' | 'update' }
>;

// One kind of line that the app logs. At each commit, an alert reads its
// records from the store, compares them by key with what it read at the
// commit before (a snapshot differential), and logs the changes it reports.
// An alert that throws keeps what it read before, so the next commit compares
// again and it loses nothing.
export abstract class Alert<Data extends Record<string, unknown>> {
  readonly #differential: SnapshotDifferential<Data>;
  // What the alert read at the commit before; empty before the first scan. A
  // diff that does not finish leaves it as it was.
  readonly #index = new MemorySnapshotIndex();

  constructor(options: SnapshotDifferentialOptions<Data>) {
    this.#differential = new SnapshotDifferential(options);
  }

  protected abstract records(sql: SQLTagStore): readonly Data[];

  protected abstract line(change: Change<Data>): string | null;

  // What the store holds now, read and not logged.
  async baseline(sql: SQLTagStore): Promise<void> {
    await Array.fromAsync(this.lines(sql));
  }

  async *lines(sql: SQLTagStore): AsyncGenerator<string> {
    const changes = this.#differential.diff(this.records(sql), this.#index);
    for await (const change of changes) {
      if (change.type === 'insert' || change.type === 'update') {
        const line = this.line(change);
        if (line !== null) yield line;
      }
    }
  }
}
