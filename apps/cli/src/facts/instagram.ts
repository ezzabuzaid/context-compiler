import type { StatusLine } from '@workspace/imports';

import { SetupFact } from './setup-fact.ts';

type InstagramLine = Extract<StatusLine, { type: 'instagram' }>;

const instagram = 'instagram';

// The Instagram sign-in of the user's browser.
export class InstagramFact extends SetupFact {
  override readonly hints = ['settings'] as const;

  async read(): Promise<InstagramLine> {
    const on = this.imports
      .saved()
      .enabled.some(({ connector }) => connector === instagram);
    return {
      type: 'instagram',
      instagram: {
        connectors: [instagram],
        // @eltjs/sdk-chromium-cookies finds a session only with the browser's
        // key from the keychain, and macOS can ask the user for that. Once it
        // can tell without the key (elt #10395), this is ready or signed-out.
        kind: on ? 'unknown' : 'not-needed',
      },
    };
  }
}
