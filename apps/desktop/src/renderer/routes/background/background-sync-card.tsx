import { Item, ItemActions, ItemContent } from '@zukhruf/shadcn';
import { useCallback, useRef } from 'react';

import { useBackgroundSyncCommand } from '../../components/background-sync-context.ts';
import { Refusal } from '../../components/refusal.tsx';
import { useBackgroundSync } from '../../feed-store.ts';
import { JobCrashing } from './job-crashing.tsx';
import { JobOff } from './job-off.tsx';
import { JobRestarting } from './job-restarting.tsx';
import { JobRunning } from './job-running.tsx';
import { JobStarting } from './job-starting.tsx';
import { JobStopping } from './job-stopping.tsx';
import { RestartButton } from './restart-button.tsx';
import { ShowLogButton } from './show-log-button.tsx';
import { TurnOnButton } from './turn-on-button.tsx';

export function BackgroundSyncCard() {
  const job = useBackgroundSync();
  const { answer } = useBackgroundSyncCommand();
  if (job.kind === 'reading' || job.kind === 'ended') return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-medium">Background sync</h3>
      <Item variant="outline">
        <ItemContent>
          <Job />
        </ItemContent>
        <ItemActions>
          <JobActions />
        </ItemActions>
      </Item>
      <Refusal answer={answer} />
    </section>
  );
}

// What the user asked for shows until the feed has it. A stop that was answered
// has ended the job.
function Job() {
  const job = useBackgroundSync();
  const { asked, running } = useBackgroundSyncCommand();
  if (asked === 'restart') return <JobRestarting />;
  if (asked === 'start') return <JobStarting lastExit={null} />;
  if (asked === 'stop') return running ? <JobStopping /> : <JobOff />;
  switch (job.kind) {
    case 'off':
      return <JobOff />;
    case 'starting':
      return <JobStarting lastExit={job.lastExit} />;
    case 'running':
      return <JobRunning since={job.since} />;
    case 'crashing':
      return <JobCrashing since={job.since} lastExit={job.lastExit} />;
    case 'reading':
    case 'ended':
      return null;
  }
}

// Apart from the look of the job, which changes at once with a press: a button
// that a new look replaced would lose the keyboard focus.
function JobActions() {
  const job = useBackgroundSync();
  const { asked, running } = useBackgroundSyncCommand();
  const { swapRef, leaveRef } = useKeepFocus();
  const off =
    asked === undefined
      ? job.kind === 'off'
      : asked === 'start' || (asked === 'stop' && !running);
  if (off) return <TurnOnButton ref={swapRef} />;
  return (
    <>
      {(job.kind === 'starting' || job.kind === 'crashing') && (
        <ShowLogButton ref={leaveRef} />
      )}
      <RestartButton ref={swapRef} />
    </>
  );
}

// Keeps the keyboard focus in the card when the button that has it goes.
// swapRef: of the two buttons that take each other's place, so the new one gets
// it. leaveRef: of a button that goes from beside one of them, which gets it.
// React calls a cleanup while the old button is still in the page. The refs are
// stable, so only a button that goes moves the focus.
function useKeepFocus() {
  const hadFocusRef = useRef(false);
  const shownRef = useRef<HTMLButtonElement>(null);
  const swapRef = useCallback((button: HTMLButtonElement) => {
    shownRef.current = button;
    if (hadFocusRef.current) button.focus();
    return () => {
      hadFocusRef.current = document.activeElement === button;
    };
  }, []);
  const leaveRef = useCallback(
    (button: HTMLButtonElement) => () => {
      if (document.activeElement === button) shownRef.current?.focus();
    },
    [],
  );
  return { swapRef, leaveRef };
}
