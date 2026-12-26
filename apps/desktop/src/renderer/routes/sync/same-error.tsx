import { OutcomeCard } from './outcome-card.tsx';

export function SameError() {
  return (
    <OutcomeCard status="error" title="Sync failed">
      Same error as the last sync
    </OutcomeCard>
  );
}
