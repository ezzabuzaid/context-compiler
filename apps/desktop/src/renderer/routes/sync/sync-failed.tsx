import { StatusIndicator } from '@zukhruf/ui';

export function SyncFailed({ error }: { readonly error: string }) {
  return (
    <StatusIndicator status="error" role="status">
      Failed · {error}
    </StatusIndicator>
  );
}
