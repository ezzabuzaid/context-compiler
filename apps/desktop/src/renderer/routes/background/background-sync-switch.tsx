import { Label, Switch } from '@zukhruf/shadcn';

import { useBackgroundSyncCommand } from '../../components/background-sync-context.ts';
import { useBackgroundSync } from '../../feed-store.ts';

export function BackgroundSyncSwitch() {
  const job = useBackgroundSync();
  const { asked, running, run } = useBackgroundSyncCommand();
  if (job.kind === 'reading' || job.kind === 'ended') return null;
  return (
    <Label>
      Background sync
      <Switch
        checked={asked === undefined ? job.kind !== 'off' : asked !== 'stop'}
        disabled={running}
        onCheckedChange={(on) => {
          run(on ? 'start' : 'stop');
        }}
      />
    </Label>
  );
}
