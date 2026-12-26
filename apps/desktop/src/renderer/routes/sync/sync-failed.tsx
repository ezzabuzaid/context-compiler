import type { SyncOutcome } from '../../../contract/desktop.ts';
import { OutcomeCard } from './outcome-card.tsx';
import { useBannerShowsError } from './use-banner-shows-error.ts';

export function SyncFailed({
  outcome,
}: {
  readonly outcome: Extract<SyncOutcome, { kind: 'failed' }>;
}) {
  const shown = useBannerShowsError(outcome);
  return (
    <OutcomeCard status="error" title="Sync failed">
      {shown ? undefined : outcome.error}
    </OutcomeCard>
  );
}
