import type postgres from 'postgres';

// The connectors named as rows of begun(name, at), each with the instant from
// which on its passes count: a clear took what those before it loaded.
export function begunRows(
  tx: postgres.TransactionSql,
  begun: ReadonlyMap<string, string>,
) {
  return tx`(SELECT name, at::timestamptz AS at
    FROM unnest(${[...begun.keys()]}::text[], ${[...begun.values()]}::text[]) b(name, at)) begun`;
}
