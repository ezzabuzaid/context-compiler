import { Item, ItemActions } from '@zukhruf/shadcn';

import { OpenInstagramButton } from '../../../components/open-instagram-button.tsx';
import { InstagramState } from '../../setup/instagram-state.tsx';
import { NeedLook } from './need-look.tsx';

export function InstagramNeed() {
  return (
    <Item role="listitem">
      <NeedLook to="/setup" title="Instagram sign-in">
        <InstagramState />
      </NeedLook>
      <ItemActions className="max-w-1/2 flex-col items-end">
        <OpenInstagramButton />
      </ItemActions>
    </Item>
  );
}
