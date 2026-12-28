import {
  type Dispatch,
  type SetStateAction,
  memo,
  useLayoutEffect,
} from 'react';

import { knownConnector } from '../../feed-store.ts';
import { useCommand } from '../../use-command.ts';
import type { ConnectorSwitchCommands } from './connector-switch-context.ts';

// Holds the switch command of one connector and draws nothing: a hook holds one
// command, and the provider needs one for each connector.
//
// memo: it hands its command over at each render, which renders the provider,
// so it may render only when its own command changes.
export const ConnectorSwitchCommand = memo(function ConnectorSwitchCommand({
  connector,
  setCommands,
}: {
  readonly connector: string;
  readonly setCommands: Dispatch<SetStateAction<ConnectorSwitchCommands>>;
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
  // Before the paint, so that no page shows without its switch.
  useLayoutEffect(() => {
    setCommands((commands) => new Map(commands).set(connector, command));
  });
  return null;
});
