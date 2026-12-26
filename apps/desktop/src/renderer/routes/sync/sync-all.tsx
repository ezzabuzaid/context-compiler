import { TheButton } from '@zukhruf/ui';
import { RotateCw } from 'lucide-react';

import { useSyncAll } from './sync-all-context.ts';

export function SyncAll() {
  const { state, run } = useSyncAll();
  return (
    <TheButton
      variant="outline"
      size="sm"
      icon={RotateCw}
      loading={state.kind === 'running'}
      onClick={() => {
        run();
      }}
    >
      Sync All
    </TheButton>
  );
}
