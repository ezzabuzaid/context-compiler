import { useCommand } from '../use-command.ts';
import { CommandButton } from './command-button.tsx';

export function ChooseGoogleClientButton() {
  const command = useCommand(() => window.desktop.chooseGoogleClient());
  return <CommandButton command={command}>Choose File…</CommandButton>;
}
