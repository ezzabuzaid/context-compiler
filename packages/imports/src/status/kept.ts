import type postgres from 'postgres';

// The connectors among those named that still have rows, of their streams or of
// the text of their files. connectors: for each, the view over that text.
// extraction_coverage names every table a connector ever loaded, where stream_status names only
// those of the streams that an install recorded (elt ADR 0055). Only the rows
// tell, since a clear leaves the history as it is.
export async function readHolding(
  tx: postgres.TransactionSql,
  connectors: ReadonlyMap<string, string | undefined>,
): Promise<ReadonlySet<string>> {
  if (connectors.size === 0) return new Set();
  const names = [...connectors.keys()];
  const tables = await tx<{ readonly name: string; readonly table: string }[]>`
      SELECT DISTINCT split_part(connector, ':', 1) AS name,
        target_table AS table
      FROM marts.extraction_coverage
      WHERE split_part(connector, ':', 1) = ANY(${names}::text[])
        AND target_exists
      UNION SELECT text.name, viewname
      FROM unnest(${names}::text[],
          ${names.map((name) => connectors.get(name) ?? null)}::text[]) text(name, view)
        JOIN pg_views ON schemaname = 'marts' AND viewname = text.view`;
  if (tables.length === 0) return new Set();
  const held = await tx<{ readonly name: string }[]>`
      SELECT DISTINCT name FROM (${tables.map(
        ({ name, table }, index) => tx`
        ${index === 0 ? tx`` : tx`UNION ALL`}
        (SELECT ${name}::text AS name FROM ${tx(`marts.${table}`)} LIMIT 1)`,
      )}) held`;
  return new Set(held.map(({ name }) => name));
}
