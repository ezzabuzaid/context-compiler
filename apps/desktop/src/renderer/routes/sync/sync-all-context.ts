import { createContext, use } from 'react';

import type { Answer, SyncOutcome } from '../../../contract/desktop.ts';

type SyncAllState =
  // begun: the connectors whose pass started or ended since the press.
  | { readonly kind: 'running'; readonly begun: ReadonlySet<string> }
  // answer: null before the first press, and once a refusal no longer holds.
  | {
      readonly kind: 'idle';
      readonly answer: Answer<readonly SyncOutcome[]> | null;
    };

type SyncAll = {
  readonly state: SyncAllState;
  readonly run: () => void;
};

export const SyncAllContext = createContext<SyncAll | null>(null);

// The one Sync All, whose status and button stand apart in the bar.
export function useSyncAll(): SyncAll {
  const syncAll = use(SyncAllContext);
  if (syncAll === null) throw new Error('No SyncAllProvider is above.');
  return syncAll;
}
