import { SetupFact } from './setup-fact.ts';

// The user's Google account, which connectors that are on may need. It says
// nothing yet.
export class GoogleFact extends SetupFact {
  override readonly hints = ['setup', 'settings'] as const;

  async read(): Promise<null> {
    return null;
  }
}
