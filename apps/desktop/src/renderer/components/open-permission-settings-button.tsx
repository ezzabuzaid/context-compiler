import type { Permission } from '../../contract/connectors.ts';
import { permissionNames } from '../../contract/permission-names.ts';
import { useCommand } from '../use-command.ts';
import { CommandButton } from './command-button.tsx';

export function OpenPermissionSettingsButton({
  permission,
}: {
  readonly permission: Permission;
}) {
  const command = useCommand(() =>
    window.desktop.openPermissionSettings(permission),
  );
  return (
    <CommandButton command={command}>
      Open Settings
      <span className="sr-only"> for {permissionNames[permission]}</span>
    </CommandButton>
  );
}
