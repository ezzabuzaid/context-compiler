import { Item, ItemContent, ItemMedia, ItemTitle } from '@zukhruf/shadcn';

import { ConnectorIcon } from '../../components/connector-icon.tsx';
import { useInstagramSignIn } from '../../feed-store.ts';
import { InstagramAction } from './instagram-action.tsx';
import { InstagramState } from './instagram-state.tsx';
import { Optional } from './optional.tsx';

export function InstagramRow() {
  const instagram = useInstagramSignIn();
  if (instagram.kind === 'ended') return null;
  return (
    <Item role="listitem" variant="outline">
      <ItemMedia>
        <ConnectorIcon title="Instagram sign-in" size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          Instagram sign-in <Optional />
        </ItemTitle>
        <InstagramState />
      </ItemContent>
      <InstagramAction />
    </Item>
  );
}
