import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
  Spinner,
} from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import { ConnectorIcon } from '../../components/connector-icon.tsx';
import { RetryFeedButton } from '../../components/retry-feed-button.tsx';
import { useFirstRun, useImports } from '../../feed-store.ts';
import { RowState } from './row-state.tsx';

export function WarehouseRow() {
  const imports = useImports();
  const firstRun = useFirstRun();
  if (imports.kind === 'ended') return null;
  return (
    <Item role="listitem">
      <ItemMedia>
        <ConnectorIcon title={firstRun ? '2' : 'Warehouse'} size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>Warehouse</ItemTitle>
        <RowState>
          {imports.kind === 'reading' ? (
            <Spinner />
          ) : imports.kind === 'reachable' ? (
            <StatusIndicator status="success">Connected</StatusIndicator>
          ) : (
            <StatusIndicator status="warning">Cannot reach it</StatusIndicator>
          )}
        </RowState>
      </ItemContent>
      {imports.kind === 'unreachable' && (
        <ItemActions className="max-w-1/2">
          <RetryFeedButton variant="default" />
        </ItemActions>
      )}
    </Item>
  );
}
