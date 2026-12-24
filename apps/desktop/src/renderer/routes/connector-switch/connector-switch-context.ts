import { createContext, use } from 'react';

import type { Command } from '../../use-command.ts';

type ConnectorSwitchCommand = Command<null, boolean>;

export const ConnectorSwitchContext =
  createContext<ConnectorSwitchCommand | null>(null);

// The one command that turns a connector on or off, which its switch and the
// state in its header both show.
export function useConnectorSwitch(): ConnectorSwitchCommand {
  const command = use(ConnectorSwitchContext);
  if (command === null) throw new Error('No ConnectorSwitchProvider is above.');
  return command;
}
