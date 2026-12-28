import { TheButton } from '@zukhruf/ui';
import type { LucideIcon } from 'lucide-react';
import { type ReactNode, useId } from 'react';

import type { CommandButtonVariant } from '../../components/command-button.tsx';
import { Refusal } from '../../components/refusal.tsx';
import { useConnector } from '../../feed-store.ts';
import { useSync } from './sync-context.ts';

// Syncs the connector of the SyncProvider above. Its children are its label:
// Sync in the header, Try Again beside a failure. The page can show both, so a
// refusal is beside the one that was pressed.
export function SyncButton({
  icon,
  variant = 'outline',
  children,
}: {
  readonly icon?: LucideIcon;
  readonly variant?: CommandButtonVariant;
  readonly children: ReactNode;
}) {
  const id = useId();
  const { connector, answer, running, pressed, press } = useSync();
  const status = useConnector(connector);
  if (status?.kind !== 'on') return null;
  return (
    <>
      <div className="max-w-xs empty:hidden">
        {pressed === id && <Refusal answer={answer} />}
      </div>
      <TheButton
        variant={variant}
        size="sm"
        icon={icon}
        loading={running}
        disabled={status.state.kind === 'syncing'}
        onClick={() => {
          press(id);
        }}
      >
        {children}
      </TheButton>
    </>
  );
}
