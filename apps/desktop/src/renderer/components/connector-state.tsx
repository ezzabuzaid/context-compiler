import { StatusIndicator } from '@zukhruf/ui';

import { useConnector } from '../feed-store.ts';
import { useConnectorStatus } from './use-connector-status.ts';

// The mark with its words, for the connector's own page.
export function ConnectorState({ connector }: { readonly connector: string }) {
  const { status, text } = useConnectorStatus(connector);
  const known = useConnector(connector);
  // ClosedAppNotice says it, with the button that opens the app.
  if (
    known?.kind === 'on' &&
    known.state.kind === 'synced' &&
    known.state.loaded.currency.kind === 'closed'
  )
    return null;
  return (
    <StatusIndicator status={status} role="status">
      {text}
    </StatusIndicator>
  );
}
