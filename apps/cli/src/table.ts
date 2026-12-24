const bytes = (value: Uint8Array) => `<${value.byteLength} bytes>`;
const numbers = new Intl.NumberFormat('en');
const plurals = new Intl.PluralRules('en');

// A count with its noun in the matching number: "1 row", "1,200 rows".
export function counted(count: number, noun: string): string {
  return `${numbers.format(count)} ${plurals.select(count) === 'one' ? noun : `${noun}s`}`;
}

// Text as one line within 60 columns.
function cell(value: string | null): string {
  if (value === null) return '';
  const text = value.replaceAll(/\s+/g, ' ');
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}

export function table(
  headers: readonly string[],
  rows: readonly (readonly (string | null)[])[],
): string {
  const cells = rows.map((row) => row.map(cell));
  const widths = headers.map((header, column) =>
    Math.max(header.length, ...cells.map((row) => row[column]?.length ?? 0)),
  );
  const line = (values: readonly string[]) =>
    values
      .map((value, column) => value.padEnd(widths[column] ?? 0))
      .join('  ')
      .trimEnd();
  return [line(headers), ...cells.map(line)].join('\n');
}

// JSON for scripts: 64-bit integers keep their digits as strings.
export function json(value: unknown, space: number): string {
  return JSON.stringify(
    value,
    (_, item: unknown) =>
      typeof item === 'bigint'
        ? item.toString()
        : item instanceof Uint8Array
          ? bytes(item)
          : item,
    space,
  );
}
