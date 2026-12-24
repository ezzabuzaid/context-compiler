import type { Settings } from '@workspace/settings';

import type { Fact } from './fact.ts';

// The notify limit and the problems that lasted longer. It says nothing while
// no process looks for such problems: an empty list would say that none lasts.
export function alertsFact(_settings: Settings): Fact {
  return {
    hints: ['alerts'],
    read: async () => null,
  };
}
