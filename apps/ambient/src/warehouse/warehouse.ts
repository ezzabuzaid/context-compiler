import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { open } from '@zukhruf/sqlite-open';
import postgres from 'postgres';

import type { Evidence } from '../contracts/evidence.ts';

// The connectors selected in the settings folder, read from its published
// settings view, not Settings (whose constructor writes), and the warehouse
// at url that every connector loads into.
export class Warehouse {
  readonly #settings: string;
  readonly url: string;

  constructor(settings: string, url: string) {
    this.#settings = settings;
    this.url = url;
  }

  get settingsPath(): string {
    return join(this.#settings, 'settings.sqlite');
  }

  sources(): { name: string; error: string | null }[] {
    using db = open(this.settingsPath, { readOnly: true });
    return db
      .prepare('SELECT connector,connection_error FROM selected_connectors')
      .all()
      .map((row) => ({
        name: String(row.connector),
        error:
          row.connection_error === null ? null : String(row.connection_error),
      }));
  }

  // The role of url reads marts only, as of now: no writes, no refresh.
  async query(sql: string): Promise<Evidence[]> {
    await using client = postgres(this.url, { max: 1, onnotice: () => {} });
    const rows = await client.unsafe(sql);
    return rows.slice(0, 20).map((row) => {
      const data = { ...row };
      const serialized = JSON.stringify(data);
      if (serialized.length > 12_000)
        throw new Error(
          'A warehouse row exceeds the context budget. Select fewer columns or use substr.',
        );
      return {
        id: `warehouse:${createHash('sha256').update(sql).update(serialized).digest('hex')}`,
        source: sql,
        data,
      };
    });
  }
}
