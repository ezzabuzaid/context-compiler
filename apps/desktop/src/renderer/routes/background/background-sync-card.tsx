import { useBackgroundSyncCommand } from '../../components/background-sync-context.ts';
import { Refusal } from '../../components/refusal.tsx';
import { useBackgroundSync } from '../../feed-store.ts';
import { JobCrashing } from './job-crashing.tsx';
import { JobOff } from './job-off.tsx';
import { JobRestarting } from './job-restarting.tsx';
import { JobRunning } from './job-running.tsx';
import { JobStarting } from './job-starting.tsx';

export function BackgroundSyncCard() {
  const job = useBackgroundSync();
  const { answer } = useBackgroundSyncCommand();
  if (job.kind === 'reading' || job.kind === 'ended') return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-medium">Background sync</h3>
      <Job />
      <Refusal answer={answer} />
    </section>
  );
}

function Job() {
  const job = useBackgroundSync();
  const { asked } = useBackgroundSyncCommand();
  if (asked === 'restart') return <JobRestarting />;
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
