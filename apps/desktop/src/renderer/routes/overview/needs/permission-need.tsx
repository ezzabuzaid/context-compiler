import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';
import { Link } from 'react-router';

import type { Permission } from '../../../../contract/connectors.ts';
import { accessName } from '../../../../contract/permission-names.ts';
import { ConnectorIcon } from '../../../components/connector-icon.tsx';
import { OpenPermissionSettingsButton } from '../../../components/open-permission-settings-button.tsx';

export function PermissionNeed({
  permission,
  stopped,
}: {
  readonly permission: Permission;
  readonly stopped: number;
}) {
  return (
    <Item role="listitem" variant="outline">
      <ItemMedia>
        <ConnectorIcon title="Permissions" size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          <Link to="/setup">Permissions</Link>
        </ItemTitle>
        <StatusIndicator status="warning">
          {accessName(permission)} is off, so {stopped}{' '}
          {stopped === 1 ? 'connector' : 'connectors'} cannot sync
        </StatusIndicator>
      </ItemContent>
      <ItemActions className="max-w-1/2 flex-col items-end">
        <OpenPermissionSettingsButton permission={permission} />
      </ItemActions>
    </Item>
  );
}
