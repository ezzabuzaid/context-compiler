import { Item, ItemContent, ItemTitle } from '@zukhruf/shadcn';

import { InstagramAction } from './instagram-action.tsx';
import { InstagramState } from './instagram-state.tsx';
import { RowState } from './row-state.tsx';

export function InstagramRequirement() {
  return (
    <Item role="listitem" variant="outline">
      <ItemContent>
        <ItemTitle>Instagram sign-in</ItemTitle>
        <RowState>
          <InstagramState />
        </RowState>
      </ItemContent>
      <InstagramAction />
    </Item>
  );
}
