import { TheButton } from '@zukhruf/ui';
import { RotateCw } from 'lucide-react';

import { useCommand } from '../../use-command.ts';
import { SyncAllStatus } from './sync-all-status.tsx';

export function SyncAll() {
  const { answer, running, run } = useCommand(() => window.desktop.syncAll());
  return (
    <>
      <SyncAllStatus answer={answer} running={running} />
      <TheButton
        variant="outline"
        size="sm"
        icon={RotateCw}
        loading={running}
        onClick={() => {
          run();
        }}
      >
        Sync All
      </TheButton>
    </>
  );
}
