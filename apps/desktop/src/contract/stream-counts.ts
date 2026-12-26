import type { PartialCause } from './connectors.ts';

// How many streams did not load completely, for a title, a row and a
// notification. A stream that loaded in part did not fail.
export function streamCounts({
  of,
  failed,
}: Extract<PartialCause, { kind: 'streams' }>): string {
  const partly = failed.filter(({ state }) => state === 'partial').length;
  const wholly = failed.length - partly;
  if (partly === 0) return `${wholly} of ${of} streams failed`;
  if (wholly === 0) return `${partly} of ${of} streams partly loaded`;
  return `${wholly} of ${of} streams failed, ${partly} partly loaded`;
}
