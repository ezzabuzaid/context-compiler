import type { StatusLine } from '@workspace/imports';

import { GoogleSignIn } from '../google-client-file.ts';
import { SetupFact } from './setup-fact.ts';

type GoogleLine = Extract<StatusLine, { type: 'google' }>;

const calendar = 'calendar';

// The user's Google account, which only Calendar uses, for the attachments
// that it stores: an import that stores none opens no Google session. It sends
// Google nothing. A pass can use the sign-in, so the end of one reads it again.
export class GoogleFact extends SetupFact {
  override readonly hints = ['setup', 'settings', 'pass'] as const;
  readonly #signIn = new GoogleSignIn();

  async read(): Promise<GoogleLine> {
    const needed = this.imports
      .saved()
      .enabled.some(
        ({ connector, includeAttachments }) =>
          connector === calendar && includeAttachments,
      );
    return {
      type: 'google',
      google: {
        connectors: [calendar],
        kind: needed ? await this.#signIn.state() : 'not-needed',
      },
    };
  }
}
