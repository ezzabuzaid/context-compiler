import { useGoogleAccount } from '../feed-store.ts';
import { useCommand } from '../use-command.ts';
import { CommandButton, type CommandButtonVariant } from './command-button.tsx';

export function SignInToGoogleButton({
  variant,
}: {
  readonly variant?: CommandButtonVariant;
}) {
  const google = useGoogleAccount();
  const command = useCommand(() => window.desktop.signInToGoogle());
  return (
    <CommandButton command={command} variant={variant}>
      {google.kind === 'expired' ? 'Sign In Again' : 'Sign In'}
    </CommandButton>
  );
}
