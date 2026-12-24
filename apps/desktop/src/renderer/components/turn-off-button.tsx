import { useCommand } from '../use-command.ts';
import { CommandButton } from './command-button.tsx';

export function TurnOffButton({ connector }: { readonly connector: string }) {
  const command = useCommand(() => window.desktop.disable(connector));
  return <CommandButton command={command}>Turn Off</CommandButton>;
}
