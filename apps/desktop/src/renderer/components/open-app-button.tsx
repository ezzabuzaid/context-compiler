import { useCommand } from '../use-command.ts';
import { CommandButton } from './command-button.tsx';

export function OpenAppButton({
  connector,
  app,
}: {
  readonly connector: string;
  readonly app: string;
}) {
  const command = useCommand(() => window.desktop.openApp(connector));
  return <CommandButton command={command}>Open {app}</CommandButton>;
}
