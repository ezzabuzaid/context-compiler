import type postgres from 'postgres';

// How the newest attempt of a stream ended that was not stopped. never: none
// ended yet.
export type StreamOutcome =
  | { readonly state: 'never' | 'succeeded' }
  // The attempt, by its id, that did not load the stream completely.
  | {
      readonly state: 'partial' | 'failed';
      readonly stream: string;
      readonly attempt: string;
    };

// The streams of each connector named. A pass reads only the streams whose
// change signal changed, so a stream's newest attempt can be older than the
// newest pass. It can also have failed in a pass that was stopped while it
// read other streams.
export async function readStreams(
  tx: postgres.TransactionSql,
  connectors: readonly string[],
): Promise<ReadonlyMap<string, readonly StreamOutcome[]>> {
  const rows = await tx<Record<string, unknown>[]>`
    SELECT split_part(s.connector, ':', 1) AS name, s.stream,
      ended.attempt_id, ended.status
    FROM marts.stream_status s LEFT JOIN LATERAL (
      SELECT s.latest_attempt_id AS attempt_id, s.status
      WHERE s.status NOT IN ('running', 'cancelled')
      UNION ALL
      (SELECT c.attempt_id, c.status FROM marts.extraction_coverage c
        WHERE s.status IN ('running', 'cancelled')
          AND c.connector = s.connector AND c.stream = s.stream
          AND c.status NOT IN ('running', 'cancelled')
        ORDER BY c.attempt_id DESC LIMIT 1)
    ) ended ON true
    WHERE split_part(s.connector, ':', 1) = ANY(${[...connectors]}::text[])`;
  return new Map(
    Array.from(
      Map.groupBy(rows, ({ name }) => String(name)),
      ([name, streams]) => [name, streams.map(outcome)],
    ),
  );
}

function outcome({
  stream,
  attempt_id: attempt,
  status,
}: Record<string, unknown>): StreamOutcome {
  switch (status) {
    case null:
      return { state: 'never' };
    case 'succeeded':
      return { state: status };
    case 'partial':
    case 'failed':
      return {
        state: status,
        stream: String(stream),
        attempt: String(attempt),
      };
    default:
      throw new TypeError(
        `A sync history view gave ${String(status)} for how a stream ended`,
      );
  }
}
