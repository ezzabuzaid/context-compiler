import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import type { LastExit } from '../../../contract/background-sync.ts';
import type { Instant } from '../../../contract/instant.ts';
import { Moment } from '../../components/moment.tsx';
import { LastExitText } from './last-exit-text.tsx';
import { RestartButton } from './restart-button.tsx';
import { ShowLogButton } from './show-log-button.tsx';

export function JobCrashing({
  since,
  lastExit,
}: {
  readonly since: Instant;
  readonly lastExit: LastExit;
}) {
  return (
    <Item variant="outline">
      <ItemContent>
        <ItemTitle>
          <StatusIndicator status="error">
            Restarting again and again
          </StatusIndicator>
        </ItemTitle>
        <ItemDescription>
          Since <Moment at={since} /> · <LastExitText lastExit={lastExit} />
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <ShowLogButton />
        <RestartButton />
      </ItemActions>
    </Item>
  );
}
