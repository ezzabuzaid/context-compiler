import { Item, ItemContent, ItemTitle } from '@zukhruf/shadcn';

import { InstagramAction } from './instagram-action.tsx';
import { InstagramState } from './instagram-state.tsx';

export function InstagramRequirement() {
  return (
    <Item role="listitem" variant="outline">
      <ItemContent>
        <ItemTitle>Instagram sign-in</ItemTitle>
        <InstagramState />
      </ItemContent>
      <InstagramAction />
    </Item>
  );
}
