import { Item, ItemActions } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import { RetryFeedButton } from '../../../components/retry-feed-button.tsx';
import { NeedLook } from './need-look.tsx';

export function WarehouseNeed() {
  return (
    <Item role="listitem">
      <NeedLook to="/setup" title="Warehouse">
        <StatusIndicator status="warning">Cannot reach it</StatusIndicator>
      </NeedLook>
      <ItemActions className="max-w-1/2 flex-col items-end">
        <RetryFeedButton />
      </ItemActions>
    </Item>
  );
}
