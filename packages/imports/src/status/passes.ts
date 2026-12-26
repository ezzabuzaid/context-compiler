import type postgres from 'postgres';

import { type PassStatus, combinedPass, recordedPassStatus } from '@eltjs/elt';

import { begunRows } from './begun.ts';
import { instant, optionalInstant } from './instants.ts';

// The passes of a connector's connections read as one, which is only as good
// as its worst connection.
export type Passes = {
  // When each pass that runs now started, one for each connection that runs
  // one.
  readonly running: readonly string[];
  // The newest pass that ended and was not stopped; null: none did.
  readonly ended: PassStatus | null;
  // Null while one of the connections never loaded completely.
  readonly lastSuccessAt: string | null;
  // Whether a pass before begun loaded rows, which a clear then took.
  readonly loadedBefore: boolean;
};

// The passes of each connector named that has a history. begun: for each, from
// when on they count. A connection is named
// `<connector>:<source identity>`, so the part before the colon tells whose it
// is.
//
// sync_attempts says running of an attempt whose session ended, and
// extraction_coverage says that it failed, and why. Such an attempt is older
// than a cancelled one when the server noticed the loss of its session only
// after the next pass began. So of the attempts that say running, only one
// that is newer than each that ended runs.
export async function readPasses(
  tx: postgres.TransactionSql,
  begun: ReadonlyMap<string, string>,
): Promise<ReadonlyMap<string, Passes>> {
  const rows = await tx<Record<string, unknown>[]>`
    SELECT begun.name, ended.*,
      (SELECT s.last_successful_sync_at FROM marts.sync_attempts a
        WHERE a.attempt_id = s.last_successful_attempt_id
          AND a.started_at >= begun.at) AS last_successful_sync_at,
      EXISTS (SELECT FROM marts.sync_attempts a
        WHERE a.connector = s.connector AND a.started_at < begun.at
          AND a.status IN ('succeeded', 'partial')) AS loaded_before,
      CASE WHEN s.status IN ('running', 'cancelled') THEN (
        SELECT a.started_at FROM marts.sync_attempts a
        WHERE a.connector = s.connector AND a.status = 'running'
          AND a.started_at >= begun.at
          AND a.attempt_id > COALESCE(ended.attempt_id, 0)
        ORDER BY a.attempt_id DESC LIMIT 1) END AS running_since
    FROM ${begunRows(tx, begun)}
    JOIN marts.sync_status s ON split_part(s.connector, ':', 1) = begun.name
    LEFT JOIN LATERAL (
      SELECT s.latest_attempt_id AS attempt_id, s.status, s.started_at,
        s.completed_at, s.error, s.failure_type
      WHERE s.status NOT IN ('running', 'cancelled')
        AND s.started_at >= begun.at
      UNION ALL
      (SELECT a.attempt_id, COALESCE(lost.status, a.status), a.started_at,
          COALESCE(lost.completed_at, a.completed_at),
          COALESCE(lost.error, a.error),
          COALESCE(lost.failure_type, a.failure_type)
        FROM marts.sync_attempts a LEFT JOIN LATERAL (
          SELECT c.status, c.completed_at, c.failures->0->>'error' AS error,
            c.failures->0->>'failure_type' AS failure_type
          FROM marts.extraction_coverage c
          WHERE a.status = 'running' AND c.attempt_id = a.attempt_id
            AND c.status = 'failed'
          LIMIT 1
        ) lost ON true
        WHERE s.status IN ('running', 'cancelled')
          AND a.connector = s.connector AND a.started_at >= begun.at
          AND COALESCE(lost.status, a.status) NOT IN ('running', 'cancelled')
        ORDER BY a.attempt_id DESC LIMIT 1)
    ) ended ON true`;
  return new Map(
    Array.from(
      Map.groupBy(rows, ({ name }) => String(name)),
      ([name, connections]) => [
        name,
        {
          running: connections
            .map((row) => optionalInstant(row.running_since))
            .filter((since) => since !== null),
          ended: together(connections),
          lastSuccessAt: earliest(
            connections.map((row) =>
              optionalInstant(row.last_successful_sync_at),
            ),
          ),
          loadedBefore: connections.some((row) => row.loaded_before === true),
        },
      ],
    ),
  );
}

function together(
  connections: readonly Record<string, unknown>[],
): PassStatus | null {
  const [first, ...others] = connections
    .filter(({ attempt_id: attempt }) => attempt !== null)
    .map((row) =>
      recordedPassStatus({
        status: row.status,
        startedAt: instant(row.started_at),
        completedAt: optionalInstant(row.completed_at),
        error: row.error,
        failureType: row.failure_type,
        // Read of every connection, also one whose passes were all stopped.
        lastSucceededAt: null,
        currentAsOf: null,
      }),
    );
  return first === undefined ? null : combinedPass([first, ...others]);
}

// Null when one of them is. ISO text in UTC sorts as time.
function earliest(instants: readonly (string | null)[]): string | null {
  return instants.reduce((first, next) => {
    if (first === null || next === null) return null;
    return next < first ? next : first;
  });
}
