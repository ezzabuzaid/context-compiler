import { useCommand } from '../use-command.ts';
import { CommandButton, type CommandButtonVariant } from './command-button.tsx';

export function TurnOffButton({
  connector,
  variant,
}: {
  readonly connector: string;
  readonly variant?: CommandButtonVariant;
}) {
  const command = useCommand(() => window.desktop.disable(connector));
  return (
    <CommandButton command={command} variant={variant}>
      Turn Off
    </CommandButton>
  );
}
