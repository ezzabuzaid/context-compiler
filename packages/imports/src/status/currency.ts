import type postgres from 'postgres';

import type { Currency } from '../lines/connectors.ts';
import { instant } from './instants.ts';

// How current what each connector named loaded is: as current as the least
// current of its streams that loaded. The history has no streams of a source
// that no pass installed since elt records them (elt ADR 0055); what such a
// connector loaded was current when its last complete pass began. That is later
// than the truth for a source that tells how old its store is, until its next
// pass, since the views do not give what the source said then. The map has no
// connector that loaded nothing.
export async function readCurrencies(
  tx: postgres.TransactionSql,
  connectors: readonly string[],
): Promise<ReadonlyMap<string, Currency>> {
  const names = [...connectors];
  const rows = await tx<{ readonly name: string; readonly at: unknown }[]>`
    WITH streams AS (
      SELECT split_part(connector, ':', 1) AS name, min(current_as_of) AS at
      FROM marts.stream_status
      WHERE split_part(connector, ':', 1) = ANY(${names}::text[])
      GROUP BY 1
    ), passes AS (
      SELECT split_part(s.connector, ':', 1) AS name, min(a.started_at) AS at
      FROM marts.sync_status s JOIN marts.sync_attempts a
        ON a.connector = s.connector
          AND a.attempt_id = s.last_successful_attempt_id
      WHERE split_part(s.connector, ':', 1) = ANY(${names}::text[])
      GROUP BY 1
    )
    SELECT name, COALESCE(streams.at, passes.at) AS at
    FROM streams FULL JOIN passes USING (name)
    WHERE COALESCE(streams.at, passes.at) IS NOT NULL`;
  return new Map(
    rows.map(({ name, at }) => [name, { kind: 'as-of', at: instant(at) }]),
  );
}
