import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import { ConnectorIcon } from '../../components/connector-icon.tsx';
import { OpenInstagramButton } from '../../components/open-instagram-button.tsx';
import { useInstagramSignIn } from '../../feed-store.ts';

const states = {
  'not-needed': { status: 'neutral', text: 'Not needed' },
  ready: { status: 'success', text: 'Signed in' },
  'signed-out': { status: 'warning', text: 'Signed out' },
} as const;

export function InstagramRow() {
  const instagram = useInstagramSignIn();
  if (instagram.kind === 'reading' || instagram.kind === 'ended') return null;
  const { status, text } = states[instagram.kind];
  return (
    <Item role="listitem" variant="outline">
      <ItemMedia>
        <ConnectorIcon title="Instagram sign-in" size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>Instagram sign-in</ItemTitle>
        <StatusIndicator status={status}>{text}</StatusIndicator>
      </ItemContent>
      {instagram.kind === 'signed-out' && (
        <ItemActions>
          <OpenInstagramButton />
        </ItemActions>
      )}
    </Item>
  );
}
