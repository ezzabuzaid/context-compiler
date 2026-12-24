import { SetupFact } from './setup-fact.ts';

// The Instagram sign-in of the user's browser, which connectors that are on
// may need. It says nothing yet.
export class InstagramFact extends SetupFact {
  override readonly hints = ['setup', 'settings'] as const;

  async read(): Promise<null> {
    return null;
  }
}
