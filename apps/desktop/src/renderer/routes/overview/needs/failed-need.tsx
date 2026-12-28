import { Item, ItemActions, ItemFooter } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import type { FailureCause } from '../../../../contract/connectors.ts';
import type { Need } from '../../../../contract/needs.ts';
import { accessName } from '../../../../contract/permission-names.ts';
import { ConnectorState } from '../../../components/connector-state.tsx';
import { Moment } from '../../../components/moment.tsx';
import { TurnOffButton } from '../../../components/turn-off-button.tsx';
import { SyncButton } from '../../sync/sync-button.tsx';
import { SyncProvider } from '../../sync/sync-provider.tsx';
import { SyncResult } from '../../sync/sync-result.tsx';
import { NeedLook } from './need-look.tsx';

type Failed = Extract<Need, { kind: 'failed' }>;

export function FailedNeed({
  connector: {
    connector,
    title,
    state: { kind },
  },
  state: { cause, failingSince },
}: {
  readonly connector: Failed['connector'];
  readonly state: Failed['state'];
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
          <StatusIndicator status="error">
            <Cause cause={cause} title={title} /> · failing since{' '}
            <Moment at={failingSince} />
          </StatusIndicator>
        </NeedLook>
        <Fix connector={connector} cause={cause} />
        <ItemFooter className="empty:hidden">
          <SyncResult />
        </ItemFooter>
      </Item>
    </SyncProvider>
  );
}

function Cause({
  cause,
  title,
}: {
  readonly cause: FailureCause;
  readonly title: string;
}) {
  switch (cause.kind) {
    // One that is known to be missing now is in PermissionsNeed, not this row.
    case 'no-access':
      return <>{accessName(cause.permission)} was off</>;
    case 'no-data':
      return <>{title} has no data on this Mac</>;
    case 'site-unreachable':
      return <>Cannot read {cause.site}</>;
    case 'every-stream':
      return <>Every stream failed</>;
    case 'connection':
      return <>{title} could not sync</>;
    case 'not-connected':
      return <>{title} could not start</>;
  }
}

function Fix({
  connector,
  cause,
}: {
  readonly connector: string;
  readonly cause: FailureCause;
}) {
  switch (cause.kind) {
    case 'no-data':
      return (
        <ItemActions className="max-w-1/2 flex-col items-end">
          <TurnOffButton connector={connector} />
        </ItemActions>
      );
    case 'no-access':
    case 'site-unreachable':
    case 'every-stream':
    case 'connection':
    case 'not-connected':
      // Reversed, because SyncButton has its refusal before the button.
      return (
        <ItemActions className="max-w-1/2 flex-col-reverse items-end">
          <SyncButton>Try Again</SyncButton>
        </ItemActions>
      );
  }
}
