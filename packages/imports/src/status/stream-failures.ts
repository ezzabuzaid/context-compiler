import type { StreamFailure } from '../lines/connectors.ts';

// Each distinct error of the streams that failed, once, with the streams that
// failed with it, as elt's describeFailures names a pass's copies: a store that
// refuses five streams gives its remedy once.
export function streamFailures(
  failures: readonly Pick<StreamFailure, 'stream' | 'error'>[],
): string {
  return Array.from(
    Map.groupBy(failures, ({ error }) => error),
    ([error, failed]) =>
      `${failed.map(({ stream }) => stream).join(', ')}: ${error}`,
  ).join('; ');
}
