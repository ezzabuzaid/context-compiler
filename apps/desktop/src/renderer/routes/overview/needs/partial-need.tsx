import { Item, ItemActions, ItemFooter } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import type { Need } from '../../../../contract/needs.ts';
import { streamCounts } from '../../../../contract/stream-counts.ts';
import { ConnectorState } from '../../../components/connector-state.tsx';
import { Moment } from '../../../components/moment.tsx';
import { SyncButton } from '../../sync/sync-button.tsx';
import { SyncProvider } from '../../sync/sync-provider.tsx';
import { SyncResult } from '../../sync/sync-result.tsx';
import { NeedLook } from './need-look.tsx';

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
      <Item role="listitem">
        <NeedLook
          to={`/connectors/${connector}`}
          title={title}
          beside={
            kind === 'syncing' && <ConnectorState connector={connector} />
          }
        >
          <StatusIndicator status="warning">
            <Cause cause={cause} /> · failing since <Moment at={failingSince} />
          </StatusIndicator>
        </NeedLook>
        {/* Reversed, because SyncButton has its refusal before the button. */}
        <ItemActions className="max-w-1/2 flex-col-reverse items-end">
          <SyncButton>Try Again</SyncButton>
        </ItemActions>
        <ItemFooter className="empty:hidden">
          <SyncResult />
        </ItemFooter>
      </Item>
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
