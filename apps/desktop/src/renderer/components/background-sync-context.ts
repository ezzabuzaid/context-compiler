import { createContext, use } from 'react';

import type { Command } from '../use-command.ts';

type BackgroundSyncCommand = Command<null, 'start' | 'stop' | 'restart'>;

export const BackgroundSyncContext =
  createContext<BackgroundSyncCommand | null>(null);

// The one command of the job, which the switch and the card both show.
export function useBackgroundSyncCommand(): BackgroundSyncCommand {
  const command = use(BackgroundSyncContext);
  if (command === null) throw new Error('No BackgroundSyncProvider is above.');
  return command;
}
