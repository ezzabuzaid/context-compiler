import { Item, ItemContent, ItemMedia, ItemTitle } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import { permissionNames } from '../../../contract/permission-names.ts';
import { ConnectorIcon } from '../../components/connector-icon.tsx';
import { OpenPermissionSettingsButton } from '../../components/open-permission-settings-button.tsx';
import { useFirstRun, useNeeds, usePermissions } from '../../feed-store.ts';
import { PermissionsState } from './permissions-state.tsx';
import { RowDetail } from './row-detail.tsx';
import { RowState } from './row-state.tsx';

export function PermissionsRow() {
  const permissions = usePermissions();
  const firstRun = useFirstRun();
  // Only for a connector that is on. One that others need is no failure, except
  // at the first launch, which asks for all of them.
  const needed = new Set(
    useNeeds()
      .filter((need) => need.kind === 'permission')
      .map((need) => need.permission.permission),
  );
  if (permissions.kind === 'ended') return null;
  const all = permissions.kind === 'read' ? permissions.all : [];
  return (
    <Item role="listitem">
      <ItemMedia>
        <ConnectorIcon title={firstRun ? '1' : 'Permissions'} size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>Permissions</ItemTitle>
        <RowState>
          <PermissionsState />
        </RowState>
      </ItemContent>
      {all.some(({ granted }) => !granted) && (
        <RowDetail>
          <ul className="flex flex-col gap-1.5">
            {all.map(({ permission, granted }) => (
              <li
                key={permission}
                className="flex min-h-7 flex-wrap items-center gap-2"
              >
                <StatusIndicator
                  status={
                    granted
                      ? 'success'
                      : firstRun || needed.has(permission)
                        ? 'error'
                        : 'neutral'
                  }
                  aria-label={granted ? 'Granted' : 'Missing'}
                />
                <span className="me-auto">{permissionNames[permission]}</span>
                {!granted && (
                  <OpenPermissionSettingsButton
                    permission={permission}
                    variant="link"
                  />
                )}
              </li>
            ))}
          </ul>
        </RowDetail>
      )}
    </Item>
  );
}
