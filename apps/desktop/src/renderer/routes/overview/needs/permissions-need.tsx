import { Item, ItemActions } from '@zukhruf/shadcn';

import type { Permission } from '../../../../contract/connectors.ts';
import { OpenPermissionSettingsButton } from '../../../components/open-permission-settings-button.tsx';
import { PermissionsState } from '../../setup/permissions-state.tsx';
import { NeedLook } from './need-look.tsx';

// System Settings has a pane for each permission, so the button opens the first
// one that is missing. Once it is granted, the next one is the first.
export function PermissionsNeed({ first }: { readonly first: Permission }) {
  return (
    <Item role="listitem">
      <NeedLook to="/setup" title="Permissions">
        <PermissionsState />
      </NeedLook>
      <ItemActions className="max-w-1/2 flex-col items-end">
        <OpenPermissionSettingsButton permission={first} />
      </ItemActions>
    </Item>
  );
}
