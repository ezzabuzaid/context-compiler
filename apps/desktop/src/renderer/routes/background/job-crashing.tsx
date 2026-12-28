import type { LastExit } from '../../../contract/background-sync.ts';
import type { Instant } from '../../../contract/instant.ts';
import { Moment } from '../../components/moment.tsx';
import { JobLook } from './job-look.tsx';
import { LastExitText } from './last-exit-text.tsx';

export function JobCrashing({
  since,
  lastExit,
}: {
  readonly since: Instant;
  readonly lastExit: LastExit;
}) {
  return (
    <JobLook status="error" title="Restarting again and again">
      Since <Moment at={since} />
      {lastExit.kind !== 'unknown' && (
        <>
          {' '}
          · last exit: <LastExitText lastExit={lastExit} />
        </>
      )}
    </JobLook>
  );
}
