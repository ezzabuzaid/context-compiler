import { StatusIndicator } from '@zukhruf/ui';

const words = {
  removed: 'Stopped · the connector was turned off',
  interrupted: 'Stopped before it ended',
} as const;

export function SyncStopped({ why }: { readonly why: keyof typeof words }) {
  return (
    <StatusIndicator status="neutral" role="status">
      {words[why]}
    </StatusIndicator>
  );
}
