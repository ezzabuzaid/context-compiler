import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';
import { Link } from 'react-router';

import type { FailureCause } from '../../../../contract/connectors.ts';
import type { Need } from '../../../../contract/needs.ts';
import { permissionNames } from '../../../../contract/permission-names.ts';
import { ConnectorIcon } from '../../../components/connector-icon.tsx';
import { Moment } from '../../../components/moment.tsx';
import { OpenPermissionSettingsButton } from '../../../components/open-permission-settings-button.tsx';
import { TurnOffButton } from '../../../components/turn-off-button.tsx';
import { SyncButton } from '../../sync/sync-button.tsx';
import { SyncProvider } from '../../sync/sync-provider.tsx';
import { SyncResult } from '../../sync/sync-result.tsx';

type Failed = Extract<Need, { kind: 'failed' }>;

export function FailedNeed({
  connector: { connector, title },
  state: { cause, failingSince },
}: {
  readonly connector: Failed['connector'];
  readonly state: Failed['state'];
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
          <Cause cause={cause} title={title} /> · Failing since{' '}
          <Moment at={failingSince} />
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <Fix connector={connector} cause={cause} />
      </ItemActions>
    </Item>
  );
}

function Fix({
  connector,
  cause,
}: {
  readonly connector: string;
  readonly cause: FailureCause;
}) {
  switch (cause.kind) {
    case 'no-access':
      return <OpenPermissionSettingsButton permission={cause.permission} />;
    case 'no-data':
      return <TurnOffButton connector={connector} />;
    case 'site-unreachable':
    case 'every-stream':
    case 'not-connected':
      return (
        <SyncProvider connector={connector}>
          <SyncButton>Try Again</SyncButton>
          <SyncResult />
        </SyncProvider>
      );
  }
}

function Cause({
  cause,
  title,
}: {
  readonly cause: FailureCause;
  readonly title: string;
}) {
  switch (cause.kind) {
    case 'no-access':
      return <>{permissionNames[cause.permission]} is off</>;
    case 'no-data':
      return <>{title} has no data on this Mac</>;
    case 'site-unreachable':
      return <>Cannot read {cause.site}</>;
    case 'every-stream':
      return <>Every stream failed</>;
    case 'not-connected':
      return <>{cause.error}</>;
  }
}
