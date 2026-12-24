import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';
import { Link } from 'react-router';

import type { Need } from '../../../../contract/needs.ts';
import { ConnectorIcon } from '../../../components/connector-icon.tsx';
import { Moment } from '../../../components/moment.tsx';
import { SyncButton } from '../../sync/sync-button.tsx';
import { SyncProvider } from '../../sync/sync-provider.tsx';
import { SyncResult } from '../../sync/sync-result.tsx';

type PartlyFailed = Extract<Need, { kind: 'partial' }>;

export function PartialNeed({
  connector: { connector, title },
  state: { cause, failingSince },
}: {
  readonly connector: PartlyFailed['connector'];
  readonly state: PartlyFailed['state'];
}) {
  return (
    <Item role="listitem" variant="outline">
      <ItemMedia>
        <ConnectorIcon title={title} size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          <Link to={`/connectors/${connector}`}>{title}</Link>
        </ItemTitle>
        <ItemDescription>
          {cause.kind === 'streams'
            ? `${String(cause.failed.length)} of ${String(cause.of)} streams failed`
            : cause.error}{' '}
          · Failing since <Moment at={failingSince} />
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <SyncProvider connector={connector}>
          <SyncButton>Try Again</SyncButton>
          <SyncResult />
        </SyncProvider>
      </ItemActions>
    </Item>
  );
}
