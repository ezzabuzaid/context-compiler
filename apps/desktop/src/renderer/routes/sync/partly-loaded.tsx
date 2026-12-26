import type { SyncOutcome } from '../../../contract/desktop.ts';
import { OutcomeCard } from './outcome-card.tsx';
import { useBannerShowsError } from './use-banner-shows-error.ts';

export function PartlyLoaded({
  outcome,
}: {
  readonly outcome: Extract<SyncOutcome, { kind: 'partial' }>;
}) {
  const { rows, error } = outcome;
  const shown = useBannerShowsError(outcome);
  return (
    <OutcomeCard status="warning" title="Partly synced">
      {rows.toLocaleString('en')} {rows === 1 ? 'row' : 'rows'}
      {!shown && ` · ${error}`}
    </OutcomeCard>
  );
}
