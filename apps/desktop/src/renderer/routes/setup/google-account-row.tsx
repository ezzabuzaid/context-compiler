import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import { ChooseGoogleClientButton } from '../../components/choose-google-client-button.tsx';
import { ConnectorIcon } from '../../components/connector-icon.tsx';
import { SignInToGoogleButton } from '../../components/sign-in-to-google-button.tsx';
import { useGoogleAccount } from '../../feed-store.ts';
import { OpenGoogleCloudButton } from './open-google-cloud-button.tsx';

const states = {
  'not-needed': { status: 'neutral', text: 'Not needed' },
  ready: { status: 'success', text: 'Connected' },
  'no-client': { status: 'warning', text: 'Not set up' },
  'signed-out': { status: 'warning', text: 'Signed out' },
  expired: { status: 'warning', text: 'Sign-in expired' },
} as const;

export function GoogleAccountRow() {
  const google = useGoogleAccount();
  if (google.kind === 'reading' || google.kind === 'ended') return null;
  const { status, text } = states[google.kind];
  return (
    <Item role="listitem" variant="outline">
      <ItemMedia>
        <ConnectorIcon title="Google account" size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>Google account</ItemTitle>
        <StatusIndicator status={status}>{text}</StatusIndicator>
      </ItemContent>
      <ItemActions>
        {google.kind === 'no-client' && (
          <>
            <OpenGoogleCloudButton />
            <ChooseGoogleClientButton />
          </>
        )}
        {(google.kind === 'signed-out' || google.kind === 'expired') && (
          <SignInToGoogleButton />
        )}
      </ItemActions>
    </Item>
  );
}
