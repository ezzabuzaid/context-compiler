import type { Hint } from '@workspace/settings';

import type { StatusLine } from '../lines/status-line.ts';

// A part of what status --watch says beside the connectors. The feed reads it
// at its start and again at each hint of one of its kinds.
export interface Fact {
  readonly hints: readonly Hint['kind'][];
  // Its line; null: it says nothing, since what is true is not known. Once
  // signal aborts, it rejects: the end of the feed waits for it.
  read(signal: AbortSignal): Promise<StatusLine | null>;
}
