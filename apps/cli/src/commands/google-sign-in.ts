import type { Command as Declaration } from 'commander';

import type { Imports } from '@workspace/imports';

import type { TerminalHost } from '../terminal-host.ts';
import { Command, type Output } from './command.ts';

// google sign-in: signs in to the user's Google account in the browser, for
// the content that connectors read from Google.
export class GoogleSignInCommand extends Command {
  readonly name = 'sign-in';
  readonly summary =
    "Sign in to Google in the browser, for Calendar's attachments in Drive and Gmail";

  readonly #host: TerminalHost;

  constructor(imports: Imports, signal: AbortSignal, host: TerminalHost) {
    super(imports, signal);
    this.#host = host;
  }

  protected configure(declaration: Declaration): void {
    declaration.option(
      '--client <file>',
      'sign in with this Google OAuth client, the JSON of a Desktop app that Google Cloud Console downloads, and keep it',
    );
  }

  protected async run(declaration: Declaration): Promise<Output> {
    const { client } = declaration.opts<{ client?: string }>();
    await this.#host.signInToGoogle(client, this.signal);
    return {
      data: { signedIn: true },
      text: () => 'Signed in to Google.',
    };
  }
}
