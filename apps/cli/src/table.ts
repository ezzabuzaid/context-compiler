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

// Rows under their headers, each column as wide as its widest cell.
export class Table {
  readonly #rows: readonly (readonly string[])[];
  readonly #widths: readonly number[];

  constructor(
    headers: readonly string[],
    rows: readonly (readonly (string | null)[])[],
  ) {
    this.#rows = [headers, ...rows.map((row) => row.map(cell))];
    this.#widths = headers.map((_, column) =>
      Math.max(...this.#rows.map((row) => row[column]?.length ?? 0)),
    );
  }

  text(): string {
    return this.#rows.map((row) => this.#line(row)).join('\n');
  }

  // A later row for under the text, in the same columns.
  row(values: readonly (string | null)[]): string {
    return this.#line(values.map(cell));
  }

  #line(values: readonly string[]): string {
    return values
      .map((value, column) => value.padEnd(this.#widths[column] ?? 0))
      .join('  ')
      .trimEnd();
  }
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
