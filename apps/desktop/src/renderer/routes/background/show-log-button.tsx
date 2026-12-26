import type { Ref } from 'react';

import { CommandButton } from '../../components/command-button.tsx';
import { useCommand } from '../../use-command.ts';

export function ShowLogButton({
  ref,
}: {
  readonly ref: Ref<HTMLButtonElement>;
}) {
  const command = useCommand(() => window.desktop.openBackgroundLog());
  return (
    <CommandButton ref={ref} command={command}>
      Show Log
    </CommandButton>
  );
}
