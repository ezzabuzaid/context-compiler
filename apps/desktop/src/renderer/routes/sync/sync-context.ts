import { createContext, use } from 'react';

import type { SyncOutcome } from '../../../contract/desktop.ts';
import type { Command } from '../../use-command.ts';

type Sync = {
  readonly connector: string;
  readonly command: Command<SyncOutcome>;
};

export const SyncContext = createContext<Sync | null>(null);

// The Sync of the one connector that the provider above names. The button runs
// it, and the result shows its answer in another place.
export function useSync(): Sync {
  const sync = use(SyncContext);
  if (sync === null) throw new Error('No SyncProvider is above.');
  return sync;
}
