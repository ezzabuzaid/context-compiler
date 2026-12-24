import { StatusIndicator } from '@zukhruf/ui';

export function RowsLoaded({ rows }: { readonly rows: number }) {
  return (
    <StatusIndicator status="success" role="status">
      Synced · {rows.toLocaleString('en')} {rows === 1 ? 'row' : 'rows'}
    </StatusIndicator>
  );
}
