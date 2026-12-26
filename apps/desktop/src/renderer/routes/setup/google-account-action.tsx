import { ItemActions } from '@zukhruf/shadcn';

import { ChooseGoogleClientButton } from '../../components/choose-google-client-button.tsx';
import { SignInToGoogleButton } from '../../components/sign-in-to-google-button.tsx';
import { useGoogleAccount } from '../../feed-store.ts';

export function GoogleAccountAction() {
  const google = useGoogleAccount();
  switch (google.kind) {
    case 'no-client':
      return (
        <ItemActions className="max-w-1/2 flex-col items-end">
          <ChooseGoogleClientButton />
        </ItemActions>
      );
    case 'signed-out':
    case 'expired':
      return (
        <ItemActions className="max-w-1/2 flex-col items-end">
          <SignInToGoogleButton />
        </ItemActions>
      );
    case 'not-needed':
    case 'signed-in':
    case 'reading':
    case 'ended':
      return null;
  }
}
