import { client } from './status/status.ts';

// How many rows a connector has in the reader views named together, in one
// snapshot; one that the warehouse does not have has none, and one that another
// connector fills has none of this one. A table has one writer, so its is the
// newest that loaded into it. Once signal aborts, it rejects with its reason.
export async function countRows(
  url: string,
  connector: string,
  views: readonly string[],
  signal: AbortSignal,
): Promise<number> {
  await using sql = client(url, signal);
  try {
    return await sql.begin(
      'ISOLATION LEVEL REPEATABLE READ READ ONLY',
      async (tx) => {
        const made = await tx<{ readonly name: string }[]>`
          SELECT viewname AS name FROM pg_views
          WHERE schemaname = 'marts' AND viewname = ANY(${[...views]}::text[])
          EXCEPT SELECT name FROM (
            SELECT DISTINCT ON (target_table) target_table AS name,
              split_part(connector, ':', 1) AS writer
            FROM marts.extraction_coverage
            WHERE target_table = ANY(${[...views]}::text[])
              AND (written_count > 0 OR status = 'succeeded')
            ORDER BY target_table, attempt_id DESC) filled
          WHERE writer <> ${connector}`;
        let rows = 0;
        for (const { name } of made) {
          const [counted] = await tx<{ readonly rows: string }[]>`
            SELECT count(*) AS rows FROM ${tx(`marts.${name}`)}`;
          rows += Number(counted?.rows);
        }
        return rows;
      },
    );
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  }
}
