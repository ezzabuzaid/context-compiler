import {
  Item,
  ItemContent,
  ItemFooter,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import { permissionNames } from '../../../contract/permission-names.ts';
import { ConnectorIcon } from '../../components/connector-icon.tsx';
import { OpenPermissionSettingsButton } from '../../components/open-permission-settings-button.tsx';
import { usePermissions } from '../../feed-store.ts';

export function PermissionsRow() {
  const permissions = usePermissions();
  if (permissions.kind !== 'read') return null;
  const { all } = permissions;
  return (
    <Item role="listitem" variant="outline">
      <ItemMedia>
        <ConnectorIcon title="Permissions" size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>Permissions</ItemTitle>
        {all.every(({ granted }) => granted) && (
          <StatusIndicator status="success">
            All {all.length} granted
          </StatusIndicator>
        )}
      </ItemContent>
      {all.some(({ granted }) => !granted) && (
        <ItemFooter>
          <ul className="flex w-full flex-col gap-2">
            {all.map(({ permission, granted }) => (
              <li key={permission} className="flex items-center gap-2">
                <StatusIndicator
                  status={granted ? 'success' : 'warning'}
                  className="me-auto"
                >
                  {permissionNames[permission]} is {granted ? 'on' : 'off'}
                </StatusIndicator>
                {!granted && (
                  <OpenPermissionSettingsButton permission={permission} />
                )}
              </li>
            ))}
          </ul>
        </ItemFooter>
      )}
    </Item>
  );
}
