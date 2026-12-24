import { StatusIndicator } from '@zukhruf/ui';

export function PartlyLoaded({
  rows,
  error,
}: {
  readonly rows: number;
  readonly error: string;
}) {
  return (
    <StatusIndicator status="warning" role="status">
      Partly synced · {rows.toLocaleString('en')} {rows === 1 ? 'row' : 'rows'}{' '}
      · {error}
    </StatusIndicator>
  );
}
