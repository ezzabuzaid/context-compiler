import { OutcomeCard } from './outcome-card.tsx';

const reasons = {
  removed: '· The connector was turned off',
  interrupted: undefined,
  superseded: '· Another sync took over',
} as const;

export function SyncStopped({ why }: { readonly why: keyof typeof reasons }) {
  return (
    <OutcomeCard status="neutral" title="Sync stopped">
      {reasons[why]}
    </OutcomeCard>
  );
}
