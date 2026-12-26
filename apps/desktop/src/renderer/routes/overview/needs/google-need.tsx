import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';
import { Link } from 'react-router';

import type { Need } from '../../../../contract/needs.ts';
import { ChooseGoogleClientButton } from '../../../components/choose-google-client-button.tsx';
import { ConnectorIcon } from '../../../components/connector-icon.tsx';
import { SignInToGoogleButton } from '../../../components/sign-in-to-google-button.tsx';
import { GoogleAccountState } from '../../setup/google-account-state.tsx';

export function GoogleNeed({
  google,
}: {
  readonly google: Extract<Need, { kind: 'google' }>['google'];
}) {
  return (
    <Item role="listitem" variant="outline">
      <ItemMedia>
        <ConnectorIcon title="Google account" size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          <Link to="/setup">Google account</Link>
        </ItemTitle>
        <GoogleAccountState />
      </ItemContent>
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
