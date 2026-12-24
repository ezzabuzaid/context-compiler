import { CommandButton } from '../../components/command-button.tsx';
import { useCommand } from '../../use-command.ts';

export function OpenGoogleCloudButton() {
  const command = useCommand(() => window.desktop.openSite('google-cloud'));
  return <CommandButton command={command}>Open Google Cloud</CommandButton>;
}
