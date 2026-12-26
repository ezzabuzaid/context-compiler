import { Item, ItemContent, ItemTitle } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import { useAllGood } from '../../feed-store.ts';

export function AllGood() {
  const allGood = useAllGood();
  if (!allGood) return null;
  return (
    <Item variant="outline">
      <ItemContent>
        <ItemTitle>
          <StatusIndicator status="success">
            Everything on this Mac is loaded.
          </StatusIndicator>
        </ItemTitle>
      </ItemContent>
    </Item>
  );
}
