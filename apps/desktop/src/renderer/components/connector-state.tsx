import { StatusIndicator } from '@zukhruf/ui';

import { useConnectorStatus } from './use-connector-status.ts';

// The mark with its words, for the connector's own page.
export function ConnectorState({ connector }: { readonly connector: string }) {
  const { status, text } = useConnectorStatus(connector);
  return (
    <StatusIndicator status={status} role="status">
      {text}
    </StatusIndicator>
  );
}
