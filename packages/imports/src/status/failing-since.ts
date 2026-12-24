import type postgres from 'postgres';

import { instant } from './instants.ts';

// When each of these connectors, which the history says fail, began to: the
// start of the first attempt that did not load a stream completely after that
// stream's last success. The streams count and not the passes, since a pass
// that reads other streams succeeds while one still fails. Only a connector
// with no failed stream counts from its passes, and there sync_attempts says
// running of one whose session ended, so each that was neither good nor
// stopped counts.
export async function readFailingSince(
  tx: postgres.TransactionSql,
  connectors: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (connectors.length === 0) return new Map();
  const names = [...connectors];
  const rows = await tx<{ readonly name: string; readonly since: unknown }[]>`
    WITH streams AS (
      SELECT split_part(s.connector, ':', 1) AS name, min(c.started_at) AS since
      FROM marts.stream_status s JOIN marts.extraction_coverage c
        ON c.connector = s.connector AND c.stream = s.stream
          AND c.status IN ('failed', 'partial')
          AND c.attempt_id > COALESCE(s.last_successful_attempt_id, 0)
      WHERE split_part(s.connector, ':', 1) = ANY(${names}::text[])
      GROUP BY 1
    ), passes AS (
      SELECT split_part(s.connector, ':', 1) AS name, min(a.started_at) AS since
      FROM marts.sync_status s JOIN marts.sync_attempts a
        ON a.connector = s.connector
          AND a.status NOT IN ('succeeded', 'cancelled')
          AND a.attempt_id > COALESCE(s.last_successful_attempt_id, 0)
      WHERE split_part(s.connector, ':', 1) = ANY(${names}::text[])
      GROUP BY 1
    )
    SELECT name, COALESCE(streams.since, passes.since) AS since
    FROM streams FULL JOIN passes USING (name)`;
  return new Map(rows.map(({ name, since }) => [name, instant(since)]));
}
