import { Item, ItemActions } from '@zukhruf/shadcn';

import type { Need } from '../../../../contract/needs.ts';
import { ChooseGoogleClientButton } from '../../../components/choose-google-client-button.tsx';
import { SignInToGoogleButton } from '../../../components/sign-in-to-google-button.tsx';
import { GoogleAccountState } from '../../setup/google-account-state.tsx';
import { NeedLook } from './need-look.tsx';

export function GoogleNeed({
  google,
}: {
  readonly google: Extract<Need, { kind: 'google' }>['google'];
}) {
  return (
    <Item role="listitem">
      <NeedLook to="/setup" title="Google account">
        <GoogleAccountState />
      </NeedLook>
      <ItemActions className="max-w-1/2 flex-col items-end">
        {google.kind === 'no-client' ? (
          <ChooseGoogleClientButton />
        ) : (
          <SignInToGoogleButton />
        )}
      </ItemActions>
    </Item>
  );
}
