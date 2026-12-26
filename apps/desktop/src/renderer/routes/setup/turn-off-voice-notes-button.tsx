import { CommandButton } from '../../components/command-button.tsx';
import { useCommand } from '../../use-command.ts';

export function TurnOffVoiceNotesButton() {
  const command = useCommand(() => window.desktop.chooseSpeechModel(null));
  return <CommandButton command={command}>Turn Off</CommandButton>;
}
