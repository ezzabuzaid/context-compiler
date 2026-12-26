import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';
import { Link } from 'react-router';

import { ConnectorIcon } from '../../../components/connector-icon.tsx';
import { OpenInstagramButton } from '../../../components/open-instagram-button.tsx';
import { InstagramState } from '../../setup/instagram-state.tsx';

export function InstagramNeed() {
  return (
    <Item role="listitem" variant="outline">
      <ItemMedia>
        <ConnectorIcon title="Instagram sign-in" size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          <Link to="/setup">Instagram sign-in</Link>
        </ItemTitle>
        <InstagramState />
      </ItemContent>
      <ItemActions className="max-w-1/2 flex-col items-end">
        <OpenInstagramButton />
      </ItemActions>
    </Item>
  );
}
