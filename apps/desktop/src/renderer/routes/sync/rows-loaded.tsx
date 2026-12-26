import { OutcomeCard } from './outcome-card.tsx';

export function RowsLoaded({ rows }: { readonly rows: number }) {
  return (
    <OutcomeCard status="success" title="Synced">
      {rows.toLocaleString('en')} {rows === 1 ? 'row' : 'rows'}
    </OutcomeCard>
  );
}
