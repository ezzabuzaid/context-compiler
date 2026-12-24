import { StatusIndicator } from '@zukhruf/ui';

export function SameError() {
  return (
    <StatusIndicator status="error" role="status">
      Same error as the last sync
    </StatusIndicator>
  );
}
