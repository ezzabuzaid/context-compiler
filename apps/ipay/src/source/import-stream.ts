import type postgres from 'postgres';

import {
  type Properties,
  type RecordDraft,
  type SchemaRecord,
  Stream,
  type SyncMode,
  validateRecords,
} from '@eltjs/elt';
import type { PostgresReading } from '@eltjs/elt-postgresql';

import type { ImportConnector } from '../imports.ts';

// One statement of a stream's read, with its parameters.
export type ImportQuery = {
  readonly text: string;
  readonly parameters: postgres.ParameterOrJSON<never>[];
};

// How many rows a read takes from the warehouse at once.
const batch = 100;

// A stream of the rows ipay copies from one Context Compiler import. Reading
// is the same for every stream: select the rows in the pass's reading of the
// warehouse, shape each into a record, validate it against the schema; a
// stream gives the import, the query and the shape.
export abstract class ImportStream<P extends Properties> {
  abstract readonly name: string;
  abstract readonly jsonSchema: {
    readonly type: 'object';
    readonly description: string;
    readonly properties: P;
    readonly required: string[];
  };
  abstract readonly primaryKey: readonly string[];
  abstract readonly connector: ImportConnector;
  // The import's streams the rows come from: the stream is as current as the
  // least current of them.
  abstract readonly reads: readonly string[];
  readonly supportedSyncModes: readonly SyncMode[] = Object.freeze([
    'full_refresh',
    'incremental',
  ]);
  // Every read selects every matching row, so incremental copies diff
  // snapshots.
  readonly sourceDefinedCursor = true;
  readonly emitsDeletes = true;

  describe(): Stream {
    return new Stream(this);
  }

  async *read(reading: PostgresReading): AsyncGenerator<SchemaRecord<P>> {
    const { text, parameters } = await this.query(reading);
    for await (const rows of reading.sql.unsafe(text, parameters).cursor(batch))
      for (const row of rows)
        yield* validateRecords(this, [this.record(row)], 'ipay');
  }

  protected abstract query(reading: PostgresReading): Promise<ImportQuery>;

  protected abstract record(row: postgres.Row): RecordDraft<P>;
}
