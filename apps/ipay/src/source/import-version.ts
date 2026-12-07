import postgres from 'postgres';

import { Gauge } from '@eltjs/elt';

import type { ImportConnector } from '../imports.ts';

// What changes when Context Compiler starts or ends a pass of one connector's
// import, by the public sync history of the warehouse, or refreshes one of
// its derived datasets, such as the text of Mail's attachments. One query of
// the connector's own rows, so a pass of another connector reads as no
// change. The session opens in the first read.
export class ImportVersion extends Gauge<string> implements AsyncDisposable {
  readonly #connector: ImportConnector;
  readonly #sql: postgres.Sql;

  constructor(url: string, connector: ImportConnector) {
    super();
    this.#connector = connector;
    this.#sql = postgres(url, { max: 1, onnotice: () => {} });
  }

  protected async read(): Promise<string> {
    const [{ version }] = await this.#sql<[{ version: string }]>`
      SELECT concat_ws(' ', max(s.latest_attempt_id), max(s.completed_at),
        (SELECT max(d.refreshed_at) FROM marts.derived_status d WHERE starts_with(d.dataset, ${`${this.#connector}_`}))
      ) AS version
      FROM marts.stream_status s
      WHERE split_part(s.connector, ':', 1) = ${this.#connector}`;
    return version;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.#sql.end({ timeout: 5 });
  }
}
