import { Item, ItemContent, ItemTitle } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

export function JobRestarting() {
  return (
    <Item variant="outline">
      <ItemContent>
        <ItemTitle>
          <StatusIndicator status="in-progress" role="status">
            Restarting…
          </StatusIndicator>
        </ItemTitle>
      </ItemContent>
    </Item>
  );
}
