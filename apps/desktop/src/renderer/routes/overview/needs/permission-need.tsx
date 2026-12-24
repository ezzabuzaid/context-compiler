import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';

import type { Permission } from '../../../../contract/connectors.ts';
import { permissionNames } from '../../../../contract/permission-names.ts';
import { ConnectorIcon } from '../../../components/connector-icon.tsx';
import { OpenPermissionSettingsButton } from '../../../components/open-permission-settings-button.tsx';

export function PermissionNeed({
  permission,
}: {
  readonly permission: Permission;
}) {
  const name = permissionNames[permission];
  return (
    <Item role="listitem" variant="outline">
      <ItemMedia>
        <ConnectorIcon title={name} size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>{name} is off</ItemTitle>
      </ItemContent>
      <ItemActions>
        <OpenPermissionSettingsButton permission={permission} />
      </ItemActions>
    </Item>
  );
}
