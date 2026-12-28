import { useCommand } from '../use-command.ts';
import { CommandButton, type CommandButtonVariant } from './command-button.tsx';

export function ChooseGoogleClientButton({
  variant,
}: {
  readonly variant?: CommandButtonVariant;
}) {
  const command = useCommand(() => window.desktop.chooseGoogleClient());
  return (
    <CommandButton command={command} variant={variant}>
      Choose File…
    </CommandButton>
  );
}
