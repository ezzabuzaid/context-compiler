import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import type { LastExit } from '../../../contract/background-sync.ts';
import { LastExitText } from './last-exit-text.tsx';
import { RestartButton } from './restart-button.tsx';
import { ShowLogButton } from './show-log-button.tsx';

// lastExit null: no run has ended.
export function JobStarting({
  lastExit,
}: {
  readonly lastExit: LastExit | null;
}) {
  return (
    <Item variant="outline">
      <ItemContent>
        <ItemTitle>
          <StatusIndicator status="in-progress">Starting…</StatusIndicator>
        </ItemTitle>
        {lastExit !== null && (
          <ItemDescription>
            <LastExitText lastExit={lastExit} />
          </ItemDescription>
        )}
      </ItemContent>
      <ItemActions>
        <ShowLogButton />
        <RestartButton />
      </ItemActions>
    </Item>
  );
}
