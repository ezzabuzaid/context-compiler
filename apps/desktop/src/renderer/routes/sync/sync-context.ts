import { createContext, use } from 'react';

import type { SyncOutcome } from '../../../contract/desktop.ts';
import type { Command } from '../../use-command.ts';

type Sync = {
  readonly connector: string;
  // Null again once the feed shows a newer pass.
  readonly answer: Command<SyncOutcome>['answer'];
  readonly running: boolean;
  // The id of the button that asked for the last sync, of the several that a
  // page can have.
  readonly pressed: string | null;
  readonly press: (button: string) => void;
};

export const SyncContext = createContext<Sync | null>(null);

// The Sync of the one connector that the provider above names. A button runs
// it, and the result shows its answer in another place.
export function useSync(): Sync {
  const sync = use(SyncContext);
  if (sync === null) throw new Error('No SyncProvider is above.');
  return sync;
}
