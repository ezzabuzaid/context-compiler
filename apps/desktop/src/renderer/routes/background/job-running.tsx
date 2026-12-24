import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import type { Instant } from '../../../contract/instant.ts';
import { Moment } from '../../components/moment.tsx';
import { RestartButton } from './restart-button.tsx';

export function JobRunning({ since }: { readonly since: Instant }) {
  return (
    <Item variant="outline">
      <ItemContent>
        <ItemTitle>
          <StatusIndicator status="success">Running</StatusIndicator>
        </ItemTitle>
        <ItemDescription>
          Since <Moment at={since} />
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <RestartButton />
      </ItemActions>
    </Item>
  );
}
