import { ItemDescription, ItemTitle } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import type { LastExit } from '../../../contract/background-sync.ts';
import { LastExitText } from './last-exit-text.tsx';

// lastExit null: no run has ended.
export function JobStarting({
  lastExit,
}: {
  readonly lastExit: LastExit | null;
}) {
  return (
    <>
      <ItemTitle>
        <StatusIndicator status="in-progress" role="status">
          Starting…
        </StatusIndicator>
      </ItemTitle>
      {lastExit !== null && lastExit.kind !== 'unknown' && (
        <ItemDescription>
          Last exit: <LastExitText lastExit={lastExit} />
        </ItemDescription>
      )}
    </>
  );
}
