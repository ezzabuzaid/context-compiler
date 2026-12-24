import { StatusIndicator } from '@zukhruf/ui';

import { useConnectorStatus } from './use-connector-status.ts';

// The mark alone, for a row that names the connector.
export function ConnectorMark({ connector }: { readonly connector: string }) {
  const { status, text } = useConnectorStatus(connector);
  return <StatusIndicator status={status} aria-label={text} />;
}
