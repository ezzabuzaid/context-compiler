import type { Permission } from '../../contract/connectors.ts';
import { permissionNames } from '../../contract/permission-names.ts';
import { useCommand } from '../use-command.ts';
import { CommandButton, type CommandButtonVariant } from './command-button.tsx';

export function OpenPermissionSettingsButton({
  permission,
  variant,
}: {
  readonly permission: Permission;
  readonly variant?: CommandButtonVariant;
}) {
  const command = useCommand(() =>
    window.desktop.openPermissionSettings(permission),
  );
  return (
    <CommandButton command={command} variant={variant}>
      Open Settings
      <span className="sr-only"> for {permissionNames[permission]}</span>
    </CommandButton>
  );
}
