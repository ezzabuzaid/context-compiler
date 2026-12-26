import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';
import { Link } from 'react-router';

import type { FailureCause } from '../../../../contract/connectors.ts';
import type { Need } from '../../../../contract/needs.ts';
import { accessName } from '../../../../contract/permission-names.ts';
import { ConnectorIcon } from '../../../components/connector-icon.tsx';
import { ConnectorState } from '../../../components/connector-state.tsx';
import { Moment } from '../../../components/moment.tsx';
import { TurnOffButton } from '../../../components/turn-off-button.tsx';
import { SyncButton } from '../../sync/sync-button.tsx';
import { SyncProvider } from '../../sync/sync-provider.tsx';
import { SyncResult } from '../../sync/sync-result.tsx';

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
            <StatusIndicator status="error">
              <Cause cause={cause} title={title} /> · Failing since{' '}
              <Moment at={failingSince} />
            </StatusIndicator>
          </ItemContent>
          <Fix connector={connector} cause={cause} />
        </Item>
        <SyncResult />
      </div>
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
    // One that is known to be missing now is a PermissionNeed, not this row.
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
