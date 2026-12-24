// A timestamptz of the sync history as ISO text.
export function instant(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  throw new TypeError(`A sync history view gave ${String(value)} for a time`);
}

export function optionalInstant(value: unknown): string | null {
  return value === null ? null : instant(value);
}
