import { Item, ItemActions, ItemContent, ItemTitle } from '@zukhruf/shadcn';
import { StatusIndicator, TheButton } from '@zukhruf/ui';

import { useBackgroundSyncCommand } from '../../components/background-sync-context.ts';

export function JobOff() {
  const { running, run } = useBackgroundSyncCommand();
  return (
    <Item variant="outline">
      <ItemContent>
        <ItemTitle>
          <StatusIndicator status="off">Off</StatusIndicator>
        </ItemTitle>
      </ItemContent>
      <ItemActions>
        <TheButton
          variant="outline"
          size="sm"
          loading={running}
          onClick={() => {
            run('start');
          }}
        >
          Turn On
        </TheButton>
      </ItemActions>
    </Item>
  );
}
