import { CommandButton } from '../../components/command-button.tsx';
import { useCommand } from '../../use-command.ts';

export function ShowLogButton() {
  const command = useCommand(() => window.desktop.openBackgroundLog());
  return <CommandButton command={command}>Show Log</CommandButton>;
}
