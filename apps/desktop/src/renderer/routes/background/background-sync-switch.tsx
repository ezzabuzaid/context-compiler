import { Label, Switch } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import { useBackgroundSyncCommand } from '../../components/background-sync-context.ts';
import { Refusal } from '../../components/refusal.tsx';
import { useBackgroundSync } from '../../feed-store.ts';

export function BackgroundSyncSwitch() {
  const job = useBackgroundSync();
  const { answer, asked, running, run } = useBackgroundSyncCommand();
  if (job.kind === 'reading' || job.kind === 'ended') return null;
  return (
    <>
      <Refusal answer={answer} />
      <Label className="shrink-0">
        Background sync
        {asked === 'restart' && (
          <StatusIndicator status="in-progress" aria-label="Restarting…" />
        )}
        <Switch
          // Or the name of the mark would be a part of its name.
          aria-label="Background sync"
          checked={asked === undefined ? job.kind !== 'off' : asked !== 'stop'}
          disabled={running}
          onCheckedChange={(on) => {
            run(on ? 'start' : 'stop');
          }}
        />
      </Label>
    </>
  );
}
