import type { SyncOutcome } from '../../../contract/desktop.ts';
import { useSettledState } from '../../feed-store.ts';

// Whether the FailureBanner of the connector prints the error of this sync, so
// its outcome need not. The banner words an error by stream, so the texts can
// differ, and the same end of the pass tells.
//
// Known limit: when one connection failed streams and another failed as a whole
// in the same sync, the banner has only the errors of the streams.
export function useBannerShowsError({
  connector,
  error,
  endedAt,
}: Extract<SyncOutcome, { kind: 'partial' | 'failed' }>): boolean {
  const state = useSettledState(connector);
  if (state?.kind !== 'partial' && state?.kind !== 'failed') return false;
  const samePass =
    endedAt !== undefined &&
    state.endedAt !== undefined &&
    Date.parse(endedAt) === Date.parse(state.endedAt);
  const { cause } = state;
  switch (cause.kind) {
    case 'streams':
      return samePass;
    case 'connection':
    case 'site-unreachable':
    case 'every-stream':
    case 'not-connected':
      return samePass || cause.error === error;
    // These have no banner, or one with no error in it.
    case 'no-google-sign-in':
    case 'no-access':
    case 'no-data':
      return false;
  }
}
