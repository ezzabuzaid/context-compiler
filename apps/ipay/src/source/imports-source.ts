import { ClosedWorld } from '@zukhruf/snapshot-differential';
import postgres from 'postgres';

import {
  Catalog,
  type CopyConfiguration,
  type ExtractionCoverage,
  type PartitionStates,
  type Properties,
  Source,
  type SourceMessage,
  type Stream,
  type Upstream,
  diffSnapshot,
} from '@eltjs/elt';
import {
  PostgresDestination,
  type PostgresReading,
} from '@eltjs/elt-postgresql';

import { ImportUnavailableError } from '../imports.ts';
import type { ImportStream } from './import-stream.ts';
import { ImportVersion } from './import-version.ts';
import { BankMessagesStream } from './streams/bank-messages-stream.ts';
import { InvoiceEmailsStream } from './streams/invoice-emails-stream.ts';

const readers = {
  invoiceEmails: new InvoiceEmailsStream(),
  bankMessages: new BankMessagesStream(),
};
const catalog = new Catalog(
  Object.values(readers).map((reader) => reader.describe()),
);
const readersByName = new Map<string, ImportStream<Properties>>(
  Object.values(readers).map((reader) => [reader.name, reader]),
);
// How often a watch checks the imports for passes. Each check crosses the
// network to the warehouse, so it may take up to the whole interval.
const pollIntervalMs = 5000;

// Reads what ipay needs from the Context Compiler imports in the warehouse,
// which Context Compiler loads and ipay only reads: candidate invoices from
// Mail and the bank's texts from Messages.
export class ImportsSource extends Source<PostgresReading> {
  readonly identity = 'context-compiler-imports';
  protected readonly catalog = catalog;
  readonly invoiceEmails = catalog.get(readers.invoiceEmails.name);
  readonly bankMessages = catalog.get(readers.bankMessages.name);
  readonly #url: string;
  // Reads only: no pass loads through it.
  readonly #warehouse: PostgresDestination;

  constructor(url: string) {
    super();
    this.#url = url;
    this.#warehouse = new PostgresDestination({ url });
    Object.freeze(this);
  }

  // One read-only transaction as of the newest position, where no pass is
  // half loaded, so both imports are read at one moment.
  protected override async open(): Promise<PostgresReading> {
    const reading = await this.#warehouse.reading();
    if ('expired' in reading) throw new Error(reading.expired);
    return reading;
  }

  protected override readonly configErrors = [ImportUnavailableError];

  override coverage(stream: Stream): ExtractionCoverage {
    return {
      description: `Every matching row of the Context Compiler ${this.#reader(stream).connector} import, as it last synced`,
      selection: {},
    };
  }

  // As current as the import's least current stream that the rows come from,
  // by the warehouse's stream_status; an import with no status for one of
  // them is missing.
  override async upstream(stream: Stream): Promise<Upstream> {
    const reader = this.#reader(stream);
    await using sql = postgres(this.#url, { max: 1, onnotice: () => {} });
    const [row] = await sql<[{ at: Date | null; known: number }]>`
      SELECT min(current_as_of) AS at, count(current_as_of)::int AS known
      FROM marts.stream_status
      WHERE split_part(connector, ':', 1) = ${reader.connector} AND stream = ANY(${reader.reads})`;
    if (row.known !== reader.reads.length || row.at === null)
      throw new ImportUnavailableError(reader.connector);
    return { kind: 'periodic', at: row.at };
  }

  // One change signal for each import that the streams read.
  override changeSignals(streams: readonly Stream[]) {
    return Map.groupBy(streams, (stream) => this.#reader(stream).connector)
      .entries()
      .map(([connector, watched]) => ({
        gauge: new ImportVersion(this.#url, connector),
        streams: watched,
        interval: pollIntervalMs,
        timeout: pollIntervalMs,
      }));
  }

  protected override async *extract(
    configuration: CopyConfiguration,
    _state: unknown,
    _partition: null,
    reading: PostgresReading,
    signal: AbortSignal | undefined,
    states: PartitionStates,
  ): AsyncGenerator<SourceMessage> {
    yield* diffSnapshot(
      configuration,
      this.#reader(configuration.stream).read(reading),
      states,
      { policy: new ClosedWorld(), signal },
    );
  }

  #reader(stream: Stream): ImportStream<Properties> {
    const reader = readersByName.get(stream.name);
    if (reader === undefined)
      throw new Error(`The imports source has no stream ${stream.name}`);
    return reader;
  }
}
