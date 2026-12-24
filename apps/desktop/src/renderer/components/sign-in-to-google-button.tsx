import { useGoogleAccount } from '../feed-store.ts';
import { useCommand } from '../use-command.ts';
import { CommandButton } from './command-button.tsx';

export function SignInToGoogleButton() {
  const google = useGoogleAccount();
  const command = useCommand(() => window.desktop.signInToGoogle());
  return (
    <CommandButton command={command}>
      {google.kind === 'expired' ? 'Sign In Again' : 'Sign In'}
    </CommandButton>
  );
}
