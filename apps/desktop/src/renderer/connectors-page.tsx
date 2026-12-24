import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
  Badge,
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemTitle,
  Spinner,
} from '@zukhruf/shadcn';
import { TheButton } from '@zukhruf/ui';
import { memo, startTransition, useActionState } from 'react';

import { useConnector, useStatus } from './status-store.ts';

// The connectors as the CLI's status lists them. The page of #9637 replaces
// this list. Each part shows itself in its own kind of status.
export function ConnectorsPage() {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Connectors</h1>
      <Connecting />
      <WarehouseUnreachable />
      <FeedEnded />
      <ConnectorList />
    </main>
  );
}

function Connecting() {
  const status = useStatus();
  return status.kind === 'connecting' ? <Spinner /> : null;
}

function WarehouseUnreachable() {
  const status = useStatus();
  if (status.kind !== 'unreachable') return null;
  return (
    <Alert variant="destructive">
      <AlertTitle>The connectors could not be read</AlertTitle>
      <AlertDescription>{status.error}</AlertDescription>
      <TryAgain />
    </Alert>
  );
}

function FeedEnded() {
  const status = useStatus();
  if (status.kind !== 'ended') return null;
  return (
    <Alert variant="destructive">
      <AlertTitle>The connectors could not be read</AlertTitle>
      <AlertDescription>{status.message}</AlertDescription>
      <TryAgain />
    </Alert>
  );
}

// A part of an Alert. A call that main refuses shows its reason here, because a
// rejection that leaves the action empties the whole page.
function TryAgain() {
  const [refusal, retry, retrying] = useActionState(async () => {
    try {
      await window.desktop.retryStatus();
      return null;
    } catch (error) {
      return Error.isError(error) ? error.message : String(error);
    }
  }, null);
  return (
    <>
      <AlertAction>
        <TheButton
          variant="secondary"
          size="xs"
          loading={retrying}
          onClick={() => {
            startTransition(retry);
          }}
        >
          Try Again
        </TheButton>
      </AlertAction>
      {refusal !== null && <AlertDescription>{refusal}</AlertDescription>}
    </>
  );
}

function ConnectorList() {
  const status = useStatus();
  if (status.kind !== 'live') return null;
  return (
    <ItemGroup aria-label="Connectors">
      {Array.from(status.connectors.keys(), (id) => (
        <ConnectorItem key={id} id={id} />
      ))}
    </ItemGroup>
  );
}

// memo: the list renders at each change, and a row only when its own
// connector changed.
const ConnectorItem = memo(function ConnectorItem({
  id,
}: {
  readonly id: string;
}) {
  const connector = useConnector(id);
  if (connector === undefined) return null;
  return (
    <Item role="listitem" variant="outline">
      <ItemContent>
        <ItemTitle>{connector.title}</ItemTitle>
      </ItemContent>
      <ItemActions>
        <Badge variant={connector.enabled ? 'default' : 'secondary'}>
          {connector.enabled ? connector.state : 'disabled'}
        </Badge>
      </ItemActions>
    </Item>
  );
});
