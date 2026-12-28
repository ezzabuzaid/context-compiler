import { createContext, use } from 'react';

import type { Command } from '../../use-command.ts';

type ConnectorSwitchCommand = Command<null, boolean>;

// By connector.
export type ConnectorSwitchCommands = ReadonlyMap<
  string,
  ConnectorSwitchCommand
>;

export const ConnectorSwitchContext =
  createContext<ConnectorSwitchCommands | null>(null);

// The one command that turns a connector on or off, which its switch and its
// state show everywhere. undefined for a connector that the feed never named.
export function useConnectorSwitch(
  connector: string,
): ConnectorSwitchCommand | undefined {
  const commands = use(ConnectorSwitchContext);
  if (commands === null)
    throw new Error('No ConnectorSwitchProvider is above.');
  return commands.get(connector);
}
