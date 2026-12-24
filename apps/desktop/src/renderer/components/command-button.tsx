import { TheButton } from '@zukhruf/ui';
import type { ReactNode } from 'react';

import type { Command } from '../use-command.ts';
import { Refusal } from './refusal.tsx';

// The one look of a button that runs a command, with the refusal beside it. The
// named buttons are built on it, and each owns its command.
export function CommandButton<T>({
  command: { answer, running, run },
  children,
}: {
  readonly command: Command<T>;
  readonly children: ReactNode;
}) {
  return (
    <>
      <TheButton
        variant="outline"
        size="sm"
        loading={running}
        onClick={() => {
          run();
        }}
      >
        {children}
      </TheButton>
      <Refusal answer={answer} />
    </>
  );
}
