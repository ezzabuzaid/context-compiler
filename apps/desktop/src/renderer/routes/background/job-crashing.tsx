import { ItemDescription, ItemTitle } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import type { LastExit } from '../../../contract/background-sync.ts';
import type { Instant } from '../../../contract/instant.ts';
import { Moment } from '../../components/moment.tsx';
import { LastExitText } from './last-exit-text.tsx';

export function JobCrashing({
  since,
  lastExit,
}: {
  readonly since: Instant;
  readonly lastExit: LastExit;
}) {
  return (
    <>
      <ItemTitle>
        <StatusIndicator status="error">
          Restarting again and again
        </StatusIndicator>
      </ItemTitle>
      <ItemDescription>
        Since <Moment at={since} />
        {lastExit.kind !== 'unknown' && (
          <>
            {' '}
            · last exit: <LastExitText lastExit={lastExit} />
          </>
        )}
      </ItemDescription>
    </>
  );
}
