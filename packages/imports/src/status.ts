import { once } from 'node:events';
import { connect } from 'node:net';

import postgres from 'postgres';

import {
  type PassState,
  type PassStatus,
  type StreamPassStatus,
  combinedPass,
  recordedPassStatus,
  recordedStreamStatus,
} from '@eltjs/elt';
import type { ImportScope } from '@eltjs/source-apple-macos/import-scope';
import type { ConnectorGroup } from '@workspace/connector/connector';

import { describe } from './stop-timeline.ts';

// What status says of a connector or a stream: how its newest pass ended that
// was not stopped, or that it runs. A stop, such as a restart, a sleep or
// Ctrl-C, says nothing about either, so never also means that each pass was
// stopped.
type ShownState = 'never' | Exclude<PassState, 'cancelled'>;

type StreamStatus = {
  readonly stream: string;
  readonly state: ShownState;
  readonly lastSuccessAt: string | null;
  readonly currentAsOf: string | null;
};

// What a connector is, on or off.
export type Identity = {
  readonly connector: string;
  readonly title: string;
  readonly group: ConnectorGroup;
};

// What was saved for a connector.
export type Configured = Identity & {
  // The saved selection, on or off: in words, and as data. null: never set up.
  readonly selection: string | null;
  readonly scope: ImportScope | null;
  readonly includeAttachments: boolean | null;
};

// A connector as the settings alone know it, and whether it is on.
export type Setting = Configured & { readonly enabled: boolean };

// Whether the warehouse still holds rows of the streams of a connector that is
// off.
type Kept = { readonly kind: 'nothing' } | { readonly kind: 'data' };

const off = {
  enabled: false,
  state: null,
  completedAt: null,
  lastSuccessAt: null,
  currentAsOf: null,
  error: null,
  streams: [],
} as const;

type Off = typeof off & { readonly kept: Kept };

type On = {
  readonly enabled: true;
  readonly state: ShownState;
  readonly completedAt: string | null;
  readonly lastSuccessAt: string | null;
  // When what it loaded last matched the app's store, as a watch keeps it,
  // no later than when the app last wrote a store it writes only at times.
  readonly currentAsOf: string | null;
  readonly error: string | null;
  readonly streams: readonly StreamStatus[];
};

export type ConnectorStatus = Configured & (Off | On);

export type Status =
  | {
      readonly warehouse: 'reachable';
      readonly connectors: readonly ConnectorStatus[];
    }
  // The history of the passes is in the warehouse, so nothing is claimed of it.
  | {
      readonly warehouse: 'unreachable';
      readonly error: string;
      readonly connectors: readonly Setting[];
    };

// Why the warehouse cannot be reached. Node gives a host name whose every
// address refused an AggregateError with no message of its own.
export function unreachableReason(error: unknown): string {
  return error instanceof AggregateError
    ? error.errors.map(describe).join('; ')
    : describe(error);
}

// The seconds one statement of the read may take before postgres.js fails it
// with QUERY_TIMEOUT, which elt reads as a lost connection (elt-postgresql ADR
// 0019): a network path that goes silent would leave it waiting with no end.
// As long as postgres.js gives a connection to open. The whole read of every
// connector took 2.3 to 3.1 s over the tailnet. elt's own limit is 120 s, for
// batches of 16 MiB that this read does not send.
const statementLimit = 30;

export function offStatus(holdsRows: boolean): Off {
  return { ...off, kept: { kind: holdsRows ? 'data' : 'nothing' } };
}

// What the warehouse recorded of an enabled connector. Whatever failed, the
// history still says what loaded before, and when.
export function enabledStatus(
  { pass, lastSucceededAt, currentAsOf, streams }: Recorded = unrecorded,
  // A failure that the history could not record, or that keeps the connector
  // from running: it shows in place of the latest pass.
  failure:
    { readonly error: string; readonly failedAt: string | null } | undefined,
): On {
  const base = {
    enabled: true,
    lastSuccessAt: lastSucceededAt,
    currentAsOf,
    streams: streams.map(({ stream, state, lastSucceededAt, currentAsOf }) => ({
      stream,
      state: shownState(state),
      lastSuccessAt: lastSucceededAt,
      currentAsOf,
    })),
  } as const;
  if (failure !== undefined)
    return {
      ...base,
      state: 'failed',
      completedAt: failure.failedAt,
      error: failure.error,
    };
  // A pass reads only the streams whose change signal changed, so a
  // stream's latest attempt can be older than the latest pass. It can also
  // have failed in a pass that was stopped while it read other streams.
  const failures = streams.filter((stream) => stream.error !== null);
  let state = pass === null ? 'never' : shownState(pass.state);
  if (failures.length > 0) {
    const everyStreamFailed =
      failures.length === streams.length &&
      failures.every((stream) => stream.state === 'failed');
    state = everyStreamFailed ? 'failed' : 'partial';
  }
  return {
    ...base,
    state,
    completedAt: pass?.completedAt ?? null,
    error:
      failures.length === 0 ? (pass?.error ?? null) : streamFailures(failures),
  };
}

// Each distinct error of the streams whose latest attempt failed, once, with
// the streams that failed with it, as elt's describeFailures names a pass's
// copies: a store that refuses five streams gives its remedy once.
function streamFailures(
  failures: readonly { readonly stream: string; readonly error: string }[],
): string {
  const failed = new Map<string, string[]>();
  for (const { stream, error } of failures)
    failed.getOrInsertComputed(error, () => []).push(stream);
  return Array.from(
    failed,
    ([error, streams]) => `${streams.join(', ')}: ${error}`,
  ).join('; ');
}

function shownState(state: PassState): ShownState {
  return state === 'cancelled' ? 'never' : state;
}

// pass: null when each pass was stopped. The times are those of every
// connection, also of one whose passes were all stopped: a connector is only
// as current as its least current connection.
type Recorded = {
  readonly pass: PassStatus | null;
  readonly lastSucceededAt: string | null;
  readonly currentAsOf: string | null;
  readonly streams: readonly StreamPassStatus[];
};

const unrecorded: Recorded = {
  pass: null,
  lastSucceededAt: null,
  currentAsOf: null,
  streams: [],
};

// Each connector's latest pass and each of its streams' latest outcome, with
// the errors of its failures in that attempt, from the sync history views of
// the warehouse, read in one snapshot, of every connector or only those named.
// The latest is the newest one that was not cancelled, and the cancelled one
// only when there is no other. A connection is named `<connector>:<source
// identity>`, so the part before the colon tells whose it is, and the latest
// passes of a connector's connections read as one. The queries and their
// mapping are those of elt-postgresql's readPassStatus
// (src/postgres-passes.ts), which reads every connection of a database as one
// pass, and the newest attempt also when it was cancelled. The same snapshot
// gives which of the disabled connectors still hold rows. Once signal aborts,
// the read ends and rejects with its reason.
export async function recordedPasses(
  url: string,
  disabled: readonly string[],
  only: readonly string[] | undefined,
  signal: AbortSignal,
): Promise<{
  readonly recorded: ReadonlyMap<string, Recorded>;
  readonly holding: ReadonlySet<string>;
}> {
  await using sql = postgres(url, {
    max: 1,
    query_timeout: statementLimit,
    onnotice: () => {},
    // An end of the client leaves a connection that a silent host does not
    // answer open for 30 seconds, and with it the process; signal closes it.
    async socket(_, host, port) {
      const socket = connect({ host, port, signal });
      await once(socket, 'connect');
      socket.setNoDelay(true);
      // postgres.js types an end whose last bytes are optional, which none of
      // Node's overloads is.
      const end = socket.end.bind(socket);
      return Object.assign(socket, {
        end: (last = new Uint8Array()) => end(last),
      });
    },
  });
  const named =
    only === undefined
      ? sql``
      : sql`WHERE split_part(s.connector, ':', 1) = ANY(${[...only]}::text[])`;
  try {
    return await sql.begin(
      'ISOLATION LEVEL REPEATABLE READ READ ONLY',
      async (tx) => {
        // sync_attempts says running of an attempt whose session ended, and
        // extraction_coverage says that it failed, and why. Such an attempt is
        // older than a cancelled one when the server noticed the loss of its
        // session only after the next pass began.
        const passes = await tx<Record<string, unknown>[]>`
      SELECT split_part(s.connector, ':', 1) AS name, latest.status,
        latest.started_at, latest.completed_at, latest.error,
        latest.failure_type, s.last_successful_sync_at, s.current_as_of
      FROM marts.sync_status s CROSS JOIN LATERAL (
        (SELECT 1 AS choice, COALESCE(ended.status, a.status) AS status,
            a.started_at, COALESCE(ended.completed_at, a.completed_at) AS completed_at,
            COALESCE(ended.error, a.error) AS error,
            COALESCE(ended.failure_type, a.failure_type) AS failure_type
          FROM marts.sync_attempts a LEFT JOIN LATERAL (
            SELECT c.status, c.completed_at, c.failures->0->>'error' AS error,
              c.failures->0->>'failure_type' AS failure_type
            FROM marts.extraction_coverage c
            WHERE a.status = 'running' AND c.attempt_id = a.attempt_id
              AND c.status = 'failed'
            LIMIT 1
          ) ended ON true
          WHERE s.status = 'cancelled' AND a.connector = s.connector
            AND a.status <> 'cancelled'
          ORDER BY a.attempt_id DESC LIMIT 1)
        UNION ALL
        SELECT 2, s.status, s.started_at, s.completed_at, s.error, s.failure_type
        ORDER BY choice LIMIT 1
      ) latest ${named}`;
        const streams = await tx<Record<string, unknown>[]>`
      SELECT split_part(s.connector, ':', 1) AS name, s.connector, s.stream,
        c.status, s.last_completed_at, s.last_successful_sync_at,
        s.current_as_of,
        (SELECT string_agg(f.value->>'error', E'\n' ORDER BY f.ordinality)
          FROM jsonb_array_elements(c.failures) WITH ORDINALITY f) AS error
      FROM marts.stream_status s
      JOIN marts.extraction_coverage c ON c.stream = s.stream
        AND c.attempt_id = COALESCE(
          CASE WHEN s.status = 'cancelled' THEN (
            SELECT o.attempt_id FROM marts.extraction_coverage o
            WHERE o.connector = s.connector AND o.stream = s.stream
              AND o.status <> 'cancelled'
            ORDER BY o.attempt_id DESC LIMIT 1
          ) END, s.latest_attempt_id)
      ${named}
      ORDER BY s.stream COLLATE "C", s.connector COLLATE "C"`;
        const recorded = new Map<string, Recorded>();
        for (const [name, rows] of Map.groupBy(passes, (row) =>
          String(row.name),
        )) {
          const latest = rows.map((row) =>
            recordedPassStatus({
              status: row.status,
              startedAt: instant(row.started_at),
              completedAt: optionalInstant(row.completed_at),
              error: row.error,
              failureType: row.failure_type,
              lastSucceededAt: optionalInstant(row.last_successful_sync_at),
              currentAsOf: optionalInstant(row.current_as_of),
            }),
          );
          const every = combined(latest);
          recorded.set(name, {
            pass: combined(latest.filter(({ state }) => state !== 'cancelled')),
            lastSucceededAt: every?.lastSucceededAt ?? null,
            currentAsOf: every?.currentAsOf ?? null,
            streams: streams
              .filter((row) => row.name === name)
              .map((row) =>
                recordedStreamStatus({
                  connection: row.connector,
                  stream: row.stream,
                  status: row.status,
                  error: row.error,
                  lastCompletedAt: optionalInstant(row.last_completed_at),
                  lastSucceededAt: optionalInstant(row.last_successful_sync_at),
                  currentAsOf: optionalInstant(row.current_as_of),
                }),
              ),
          });
        }
        const wanted = disabled.filter((name) => only?.includes(name) ?? true);
        return { recorded, holding: await holdingRows(tx, wanted) };
      },
    );
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  }
}

// The connectors among those named that still have rows. extraction_coverage
// names every table a connector ever loaded, where stream_status names only
// those of the streams that an install recorded (elt ADR 0055). Only the rows
// tell, since a clear leaves the history as it is.
async function holdingRows(
  tx: postgres.TransactionSql,
  connectors: readonly string[],
): Promise<ReadonlySet<string>> {
  if (connectors.length === 0) return new Set();
  const tables = await tx<{ readonly name: string; readonly table: string }[]>`
      SELECT DISTINCT split_part(connector, ':', 1) AS name,
        target_table AS table
      FROM marts.extraction_coverage
      WHERE split_part(connector, ':', 1) = ANY(${[...connectors]}::text[])
        AND target_exists`;
  if (tables.length === 0) return new Set();
  const held = await tx<{ readonly name: string }[]>`
      SELECT DISTINCT name FROM (${tables.map(
        ({ name, table }, index) => tx`
        ${index === 0 ? tx`` : tx`UNION ALL`}
        (SELECT ${name}::text AS name FROM ${tx(`marts.${table}`)} LIMIT 1)`,
      )}) held`;
  return new Set(held.map(({ name }) => name));
}

function combined(passes: readonly PassStatus[]): PassStatus | null {
  const [first, ...others] = passes;
  return first === undefined ? null : combinedPass([first, ...others]);
}

function instant(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  throw new TypeError(`A sync history view gave ${String(value)} for a time`);
}

function optionalInstant(value: unknown): string | null {
  return value === null ? null : instant(value);
}
