import { useCommand } from '../use-command.ts';
import { CommandButton, type CommandButtonVariant } from './command-button.tsx';

export function RetryFeedButton({
  variant,
}: {
  readonly variant?: CommandButtonVariant;
}) {
  const command = useCommand(() => window.desktop.retryFeed());
  return (
    <CommandButton command={command} variant={variant}>
      Try Again
    </CommandButton>
  );
}
