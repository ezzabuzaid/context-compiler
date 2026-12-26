import type postgres from 'postgres';

import { begunRows } from './begun.ts';
import { instant } from './instants.ts';

// When each of these connectors, which the history says fail, began to: the
// start of the first attempt that did not load a stream completely after that
// stream's last success. The streams count and not the passes, since a pass
// that reads other streams succeeds while one still fails. Only a connector
// with no failed stream counts from its passes, and there sync_attempts says
// running of one whose session ended, so each that was neither good nor
// stopped counts. begun: for each connector, from when on its passes count.
export async function readFailingSince(
  tx: postgres.TransactionSql,
  begun: ReadonlyMap<string, string>,
): Promise<ReadonlyMap<string, string>> {
  if (begun.size === 0) return new Map();
  const rows = await tx<{ readonly name: string; readonly since: unknown }[]>`
    WITH begun AS (SELECT * FROM ${begunRows(tx, begun)}), streams AS (
      SELECT begun.name, min(c.started_at) AS since
      FROM begun
        JOIN marts.stream_status s ON split_part(s.connector, ':', 1) = begun.name
        JOIN marts.extraction_coverage c
        ON c.connector = s.connector AND c.stream = s.stream
          AND c.status IN ('failed', 'partial')
          AND c.attempt_id > COALESCE(s.last_successful_attempt_id, 0)
          AND c.started_at >= begun.at
      GROUP BY 1
    ), passes AS (
      SELECT begun.name, min(a.started_at) AS since
      FROM begun
        JOIN marts.sync_status s ON split_part(s.connector, ':', 1) = begun.name
        JOIN marts.sync_attempts a
        ON a.connector = s.connector
          AND a.status NOT IN ('succeeded', 'cancelled')
          AND a.attempt_id > COALESCE(s.last_successful_attempt_id, 0)
          AND a.started_at >= begun.at
      GROUP BY 1
    )
    SELECT name, COALESCE(streams.since, passes.since) AS since
    FROM streams FULL JOIN passes USING (name)`;
  return new Map(rows.map(({ name, since }) => [name, instant(since)]));
}
