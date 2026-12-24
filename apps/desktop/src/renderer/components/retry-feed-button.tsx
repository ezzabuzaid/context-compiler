import { useCommand } from '../use-command.ts';
import { CommandButton } from './command-button.tsx';

export function RetryFeedButton() {
  const command = useCommand(() => window.desktop.retryFeed());
  return <CommandButton command={command}>Try Again</CommandButton>;
}
