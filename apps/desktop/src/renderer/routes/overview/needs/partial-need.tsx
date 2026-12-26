import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';
import { Link } from 'react-router';

import type { Need } from '../../../../contract/needs.ts';
import { streamCounts } from '../../../../contract/stream-counts.ts';
import { ConnectorIcon } from '../../../components/connector-icon.tsx';
import { ConnectorState } from '../../../components/connector-state.tsx';
import { Moment } from '../../../components/moment.tsx';
import { SyncButton } from '../../sync/sync-button.tsx';
import { SyncProvider } from '../../sync/sync-provider.tsx';
import { SyncResult } from '../../sync/sync-result.tsx';

type PartlyFailed = Extract<Need, { kind: 'partial' }>;

export function PartialNeed({
  connector: {
    connector,
    title,
    state: { kind },
  },
  state: { cause, failingSince },
}: {
  readonly connector: PartlyFailed['connector'];
  readonly state: PartlyFailed['state'];
}) {
  return (
    <SyncProvider connector={connector}>
      <div role="listitem" className="flex flex-col gap-2">
        <Item variant="outline">
          <ItemMedia>
            <ConnectorIcon title={title} size="default" />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>
              <Link to={`/connectors/${connector}`}>{title}</Link>
              {kind === 'syncing' && <ConnectorState connector={connector} />}
            </ItemTitle>
            <StatusIndicator status="warning">
              <Cause cause={cause} /> · Failing since{' '}
              <Moment at={failingSince} />
            </StatusIndicator>
          </ItemContent>
          {/* Reversed, because SyncButton has its refusal before the button. */}
          <ItemActions className="max-w-1/2 flex-col-reverse items-end">
            <SyncButton>Try Again</SyncButton>
          </ItemActions>
        </Item>
        <SyncResult />
      </div>
    </SyncProvider>
  );
}

function Cause({ cause }: { readonly cause: PartlyFailed['state']['cause'] }) {
  switch (cause.kind) {
    case 'streams':
      return <>{streamCounts(cause)}</>;
    case 'connection':
      return <>One connection failed</>;
  }
}
