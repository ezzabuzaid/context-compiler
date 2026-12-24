import { TheButton } from '@zukhruf/ui';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { useConnector } from '../../feed-store.ts';
import { useSync } from './sync-context.ts';

// Syncs the connector of the SyncProvider above. Its children are its label:
// Sync in the header, Try Again beside a failure.
export function SyncButton({
  icon,
  children,
}: {
  readonly icon?: LucideIcon;
  readonly children: ReactNode;
}) {
  const {
    connector,
    command: { running, run },
  } = useSync();
  const status = useConnector(connector);
  if (status?.kind !== 'on') return null;
  return (
    <TheButton
      variant="outline"
      size="sm"
      icon={icon}
      loading={running}
      disabled={status.state.kind === 'syncing'}
      onClick={() => {
        run();
      }}
    >
      {children}
    </TheButton>
  );
}
