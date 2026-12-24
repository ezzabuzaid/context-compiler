// The root package.json installs no schema library, so the hooks check the
// JSON that npm writes with these guards.

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isStrings(value: unknown): value is Record<string, string> {
  return (
    isRecord(value) &&
    Object.values(value).every((held) => typeof held === 'string')
  );
}

export function parseJson<T>(
  text: string,
  isShape: (value: unknown) => value is T,
): T {
  const value: unknown = JSON.parse(text);
  if (!isShape(value))
    throw new Error(`JSON of another shape: ${text.slice(0, 200)}`);
  return value;
}
