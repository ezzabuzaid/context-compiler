import type postgres from 'postgres';

// The connectors among those named that still have rows. extraction_coverage
// names every table a connector ever loaded, where stream_status names only
// those of the streams that an install recorded (elt ADR 0055). Only the rows
// tell, since a clear leaves the history as it is.
export async function readHolding(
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
