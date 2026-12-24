import type { ReactNode } from 'react';

import { knownConnector } from '../../feed-store.ts';
import { useCommand } from '../../use-command.ts';
import { ConnectorSwitchContext } from './connector-switch-context.ts';

export function ConnectorSwitchProvider({
  connector,
  children,
}: {
  readonly connector: string;
  readonly children: ReactNode;
}) {
  const command = useCommand(
    (on: boolean) =>
      on ? window.desktop.enable(connector) : window.desktop.disable(connector),
    {
      shown: (feed, { asked }) =>
        knownConnector(feed, connector)?.kind === (asked ? 'on' : 'off'),
      bookmark: (read) =>
        read.kind === 'settings' && read.connectors.includes(connector),
    },
  );
  return (
    <ConnectorSwitchContext value={command}>{children}</ConnectorSwitchContext>
  );
}
