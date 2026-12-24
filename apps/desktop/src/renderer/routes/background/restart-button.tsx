import { TheButton } from '@zukhruf/ui';

import { useBackgroundSyncCommand } from '../../components/background-sync-context.ts';

export function RestartButton() {
  const { running, run } = useBackgroundSyncCommand();
  return (
    <TheButton
      variant="outline"
      size="sm"
      loading={running}
      onClick={() => {
        run('restart');
      }}
    >
      Restart
    </TheButton>
  );
}
