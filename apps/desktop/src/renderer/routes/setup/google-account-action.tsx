import { ItemActions } from '@zukhruf/shadcn';

import { ChooseGoogleClientButton } from '../../components/choose-google-client-button.tsx';
import type { CommandButtonVariant } from '../../components/command-button.tsx';
import { SignInToGoogleButton } from '../../components/sign-in-to-google-button.tsx';
import { useGoogleAccount } from '../../feed-store.ts';

export function GoogleAccountAction({
  variant,
}: {
  readonly variant?: CommandButtonVariant;
}) {
  const google = useGoogleAccount();
  switch (google.kind) {
    case 'no-client':
      return (
        <ItemActions className="max-w-1/2 flex-col items-end">
          <ChooseGoogleClientButton variant={variant} />
        </ItemActions>
      );
    case 'signed-out':
    case 'expired':
      return (
        <ItemActions className="max-w-1/2 flex-col items-end">
          <SignInToGoogleButton variant={variant} />
        </ItemActions>
      );
    case 'not-needed':
    case 'signed-in':
    case 'reading':
    case 'ended':
      return null;
  }
}
