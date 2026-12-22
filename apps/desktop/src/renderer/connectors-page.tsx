import {
  Alert,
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
import { useEffect, useState } from 'react';

import type { ConnectorStatus, DesktopApi } from '../desktop-api.ts';

type Status =
  | { readonly kind: 'loading' }
  | { readonly kind: 'loaded'; readonly connectors: readonly ConnectorStatus[] }
  | { readonly kind: 'failed'; readonly message: string };

// The connectors as the CLI's status lists them. The page of #9637 replaces
// this list.
export function ConnectorsPage({ status: load }: Pick<DesktopApi, 'status'>) {
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  useEffect(() => {
    const unmounted = new AbortController();
    load().then(
      (connectors) => {
        if (!unmounted.signal.aborted)
          setStatus({ kind: 'loaded', connectors });
      },
      (error: unknown) => {
        if (!unmounted.signal.aborted)
          setStatus({
            kind: 'failed',
            message: Error.isError(error) ? error.message : String(error),
          });
      },
    );
    return () => unmounted.abort();
  }, [load]);

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Connectors</h1>
      {status.kind === 'loading' && <Spinner />}
      {status.kind === 'failed' && (
        <Alert variant="destructive">
          <AlertTitle>The connectors could not be read</AlertTitle>
          <AlertDescription>{status.message}</AlertDescription>
        </Alert>
      )}
      {status.kind === 'loaded' && (
        <ItemGroup aria-label="Connectors">
          {status.connectors.map((connector) => (
            <Item key={connector.connector} role="listitem" variant="outline">
              <ItemContent>
                <ItemTitle>{connector.title}</ItemTitle>
              </ItemContent>
              <ItemActions>
                <Badge variant={connector.enabled ? 'default' : 'secondary'}>
                  {connector.enabled ? connector.state : 'disabled'}
                </Badge>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      )}
    </main>
  );
}
