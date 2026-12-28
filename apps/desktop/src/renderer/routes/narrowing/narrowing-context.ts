import { createContext, use } from 'react';

import type { Narrowing } from '../../../contract/narrowing.ts';
import type { Command } from '../../use-command.ts';

type NarrowingDraft = {
  // What is saved, or was just sent to be.
  readonly saved: Narrowing;
  // What the controls show: what is saved, with the user's changes.
  readonly draft: Narrowing;
  // Of a connector that is off: the controls only show what is saved.
  readonly disabled: boolean;
  // Whether Apply has something to save, or saves it now.
  readonly changed: boolean;
  readonly change: (part: Partial<Narrowing>) => void;
  readonly command: Command<null, Narrowing>;
};

export const NarrowingContext = createContext<NarrowingDraft | null>(null);

export function useNarrowing(): NarrowingDraft {
  const narrowing = use(NarrowingContext);
  if (narrowing === null)
    throw new Error('useNarrowing needs a NarrowingProvider above it.');
  return narrowing;
}
