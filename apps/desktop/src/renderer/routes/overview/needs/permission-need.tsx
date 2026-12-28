import { Item, ItemActions } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import type { Permission } from '../../../../contract/connectors.ts';
import { accessName } from '../../../../contract/permission-names.ts';
import { OpenPermissionSettingsButton } from '../../../components/open-permission-settings-button.tsx';
import { NeedLook } from './need-look.tsx';

export function PermissionNeed({
  permission,
  stopped,
}: {
  readonly permission: Permission;
  readonly stopped: number;
}) {
  return (
    <Item role="listitem">
      <NeedLook to="/setup" title="Permissions">
        <StatusIndicator status="warning">
          {accessName(permission)} is off, so {stopped}{' '}
          {stopped === 1 ? 'connector' : 'connectors'} cannot sync
        </StatusIndicator>
      </NeedLook>
      <ItemActions className="max-w-1/2 flex-col items-end">
        <OpenPermissionSettingsButton permission={permission} />
      </ItemActions>
    </Item>
  );
}
