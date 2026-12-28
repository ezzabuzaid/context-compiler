import { type ReactNode, useState } from 'react';

import { useImports } from '../../feed-store.ts';
import { ConnectorSwitchCommand } from './connector-switch-command.tsx';
import {
  type ConnectorSwitchCommands,
  ConnectorSwitchContext,
} from './connector-switch-context.ts';

export function ConnectorSwitchProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const [commands, setCommands] = useState<ConnectorSwitchCommands>(
    () => new Map(),
  );
  const connectors = useSeenConnectors();
  return (
    <ConnectorSwitchContext value={commands}>
      {[...connectors].map((connector) => (
        <ConnectorSwitchCommand
          key={connector}
          connector={connector}
          setCommands={setCommands}
        />
      ))}
      {children}
    </ConnectorSwitchContext>
  );
}

// Every connector that the feed has named. One stays when the feed ends and is
// read again, since its command can still run then.
function useSeenConnectors(): ReadonlySet<string> {
  const imports = useImports();
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  if (imports.kind === 'reading' || imports.kind === 'ended') return seen;
  const all = seen.union(imports.connectors);
  if (all.size === seen.size) return seen;
  setSeen(all);
  return all;
}
