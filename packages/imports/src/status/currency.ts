import type postgres from 'postgres';

import type { Currency } from '../lines/connectors.ts';
import { instant } from './instants.ts';

// What the source of a stream last answered of its upstream, with a time only
// once the stream loaded.
type Answer = { readonly name: string; readonly at: unknown } & (
  | { readonly upstream: 'live' | 'periodic' }
  | {
      readonly upstream: 'stopped';
      readonly writer_id: string;
      readonly writer_name: string;
    }
);

// How current what each connector named loaded is, over the streams of all its
// connections that loaded. One stream whose app is closed makes the connector
// closed, and one that its app writes only at times makes a live one as-of. The
// time is the oldest of the streams that decided, since a newer one would hide
// a stream that stopped loading. The map has no connector that loaded nothing.
export async function readCurrencies(
  tx: postgres.TransactionSql,
  connectors: readonly string[],
): Promise<ReadonlyMap<string, Currency>> {
  const rows = await tx<Answer[]>`
    SELECT DISTINCT ON (name) split_part(connector, ':', 1) AS name,
      upstream, current_as_of AS at, writer_id, writer_name
    FROM marts.stream_status
    WHERE split_part(connector, ':', 1) = ANY(${[...connectors]}::text[])
      AND current_as_of IS NOT NULL
    ORDER BY name, array_position(ARRAY['stopped', 'periodic', 'live'], upstream),
      current_as_of, writer_id`;
  return new Map(rows.map((answer) => [answer.name, currency(answer)]));
}

function currency(answer: Answer): Currency {
  switch (answer.upstream) {
    case 'live':
      return { kind: 'live' };
    case 'periodic':
      return { kind: 'as-of', at: instant(answer.at) };
    case 'stopped':
      return {
        kind: 'closed',
        at: instant(answer.at),
        app: answer.writer_name,
        bundle: answer.writer_id,
      };
  }
}
