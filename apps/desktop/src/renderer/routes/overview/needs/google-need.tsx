import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';

import type { Need } from '../../../../contract/needs.ts';
import { ChooseGoogleClientButton } from '../../../components/choose-google-client-button.tsx';
import { ConnectorIcon } from '../../../components/connector-icon.tsx';
import { SignInToGoogleButton } from '../../../components/sign-in-to-google-button.tsx';

const words = {
  'no-client': 'Not set up',
  'signed-out': 'Signed out',
  expired: 'Sign-in expired',
} as const;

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
        <ItemTitle>Google account</ItemTitle>
        <ItemDescription>{words[google.kind]}</ItemDescription>
      </ItemContent>
      <ItemActions>
        {google.kind === 'no-client' ? (
          <ChooseGoogleClientButton />
        ) : (
          <SignInToGoogleButton />
        )}
      </ItemActions>
    </Item>
  );
}
