import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import { ConnectorIcon } from '../../components/connector-icon.tsx';
import { RetryFeedButton } from '../../components/retry-feed-button.tsx';
import { useImports } from '../../feed-store.ts';

export function WarehouseRow() {
  const imports = useImports();
  if (imports.kind === 'reading' || imports.kind === 'ended') return null;
  return (
    <Item role="listitem" variant="outline">
      <ItemMedia>
        <ConnectorIcon title="Warehouse" size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>Warehouse</ItemTitle>
        {imports.kind === 'reachable' ? (
          <StatusIndicator status="success">Connected</StatusIndicator>
        ) : (
          <StatusIndicator status="warning">Cannot reach it</StatusIndicator>
        )}
      </ItemContent>
      {imports.kind === 'unreachable' && (
        <ItemActions>
          <RetryFeedButton />
        </ItemActions>
      )}
    </Item>
  );
}
