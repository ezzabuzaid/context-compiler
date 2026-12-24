import type { Imports, Parsing } from '@workspace/imports';

import { SetupFact } from './setup-fact.ts';

// The speech models on this Mac and the chosen one. It says nothing yet.
export class VoiceNotesFact extends SetupFact {
  protected readonly parsing: Parsing;

  constructor(imports: Imports, parsing: Parsing) {
    super(imports);
    this.parsing = parsing;
  }

  async read(): Promise<null> {
    return null;
  }
}
