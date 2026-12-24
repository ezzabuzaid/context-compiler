import { type ReactNode, useMemo } from 'react';

import { useCommand } from '../../use-command.ts';
import { SyncContext } from './sync-context.ts';

export function SyncProvider({
  connector,
  children,
}: {
  readonly connector: string;
  readonly children: ReactNode;
}) {
  const command = useCommand(() => window.desktop.sync(connector));
  const sync = useMemo(() => ({ connector, command }), [connector, command]);
  return <SyncContext value={sync}>{children}</SyncContext>;
}
