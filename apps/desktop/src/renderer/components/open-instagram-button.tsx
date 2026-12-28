import { useCommand } from '../use-command.ts';
import { CommandButton, type CommandButtonVariant } from './command-button.tsx';

export function OpenInstagramButton({
  variant,
}: {
  readonly variant?: CommandButtonVariant;
}) {
  const command = useCommand(() => window.desktop.openSite('instagram'));
  return (
    <CommandButton command={command} variant={variant}>
      Open instagram.com
    </CommandButton>
  );
}
