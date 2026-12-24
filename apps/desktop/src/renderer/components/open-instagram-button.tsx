import { useCommand } from '../use-command.ts';
import { CommandButton } from './command-button.tsx';

export function OpenInstagramButton() {
  const command = useCommand(() => window.desktop.openSite('instagram'));
  return <CommandButton command={command}>Open instagram.com</CommandButton>;
}
