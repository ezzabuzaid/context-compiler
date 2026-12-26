import { TheButton } from '@zukhruf/ui';
import type { Ref } from 'react';

import { useBackgroundSyncCommand } from '../../components/background-sync-context.ts';

export function RestartButton({
  ref,
}: {
  readonly ref: Ref<HTMLButtonElement>;
}) {
  const { asked, running, run } = useBackgroundSyncCommand();
  return (
    <TheButton
      ref={ref}
      variant="outline"
      size="sm"
      disabled={running}
      // Or the press would lose the keyboard focus.
      focusableWhenDisabled={asked === 'restart'}
      onClick={() => {
        run('restart');
      }}
    >
      Restart
    </TheButton>
  );
}
