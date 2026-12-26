import { type ReactNode, useMemo } from 'react';

import { SyncAllContext } from './sync-all-context.ts';
import { useSyncCommand } from './use-sync-command.ts';

export function SyncAllProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const {
    command: { answer, running, run },
    begun,
    overtaken,
  } = useSyncCommand(
    () => window.desktop.syncAll(),
    (outcomes) => outcomes,
  );
  const syncAll = useMemo(
    () => ({
      state: running
        ? { kind: 'running' as const, begun }
        : {
            kind: 'idle' as const,
            answer:
              answer?.kind === 'done'
                ? {
                    kind: 'done' as const,
                    value: answer.value.filter(
                      (outcome) => !overtaken.has(outcome),
                    ),
                  }
                : answer,
          },
      run,
    }),
    [answer, running, run, begun, overtaken],
  );
  return <SyncAllContext value={syncAll}>{children}</SyncAllContext>;
}
