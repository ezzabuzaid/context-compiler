import { type ReactNode, useMemo, useState } from 'react';

import { SyncContext } from './sync-context.ts';
import { useSyncCommand } from './use-sync-command.ts';

export function SyncProvider({
  connector,
  children,
}: {
  readonly connector: string;
  readonly children: ReactNode;
}) {
  const [pressed, setPressed] = useState<string | null>(null);
  const {
    command: { answer, running, run },
    overtaken,
  } = useSyncCommand(
    () => window.desktop.sync(connector),
    (outcome) => [outcome],
  );
  const old = answer?.kind === 'done' && overtaken.has(answer.value);
  const sync = useMemo(
    () => ({
      connector,
      answer: old ? null : answer,
      running,
      pressed,
      press: (button: string) => {
        setPressed(button);
        run();
      },
    }),
    [connector, old, answer, running, pressed, run],
  );
  return <SyncContext value={sync}>{children}</SyncContext>;
}
