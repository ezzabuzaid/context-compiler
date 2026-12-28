import type { LastExit } from '../../../contract/background-sync.ts';
import { JobLook } from './job-look.tsx';
import { LastExitText } from './last-exit-text.tsx';

// lastExit null: no run has ended.
export function JobStarting({
  lastExit,
}: {
  readonly lastExit: LastExit | null;
}) {
  if (lastExit === null || lastExit.kind === 'unknown')
    return <JobLook status="in-progress" title="Starting…" />;
  return (
    <JobLook status="in-progress" title="Starting…">
      Last exit: <LastExitText lastExit={lastExit} />
    </JobLook>
  );
}
