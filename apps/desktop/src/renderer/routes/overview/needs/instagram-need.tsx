import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';

import { ConnectorIcon } from '../../../components/connector-icon.tsx';
import { OpenInstagramButton } from '../../../components/open-instagram-button.tsx';

export function InstagramNeed() {
  return (
    <Item role="listitem" variant="outline">
      <ItemMedia>
        <ConnectorIcon title="Instagram sign-in" size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>Instagram sign-in</ItemTitle>
        <ItemDescription>Signed out</ItemDescription>
      </ItemContent>
      <ItemActions>
        <OpenInstagramButton />
      </ItemActions>
    </Item>
  );
}
