import { homedir } from 'node:os';
import { join } from 'node:path';

import { SemaphoreSlim, untilAborted } from '@zukhruf/async';

import type { DocumentParser } from '@eltjs/elt';
import {
  type GoogleRequester,
  googleSession,
  openBrowser,
} from '@eltjs/google-auth';
import {
  GMAIL_READONLY_SCOPE,
  GOOGLE_DRIVE_READONLY_SCOPE,
} from '@eltjs/google-auth/scopes';
import type { ConnectorHost } from '@workspace/connector/connector';
import type { BackgroundWatch } from '@workspace/imports';
import { Settings } from '@workspace/settings';

import { GoogleClientFile } from './google-client-file.ts';

// The CLI as the host of the connectors: Google content is read with the
// user's own OAuth client, from the CLI's configuration folder.
export class TerminalHost implements ConnectorHost {
  readonly #directory: string;
  readonly #parser: () => DocumentParser;
  readonly clock = globalThis;
  // One pass of a Calendar-sized stream needs 375 to 450 MB of heap, and a
  // watch of every connector at once exhausted it (#2714), so the process
  // runs two passes at a time.
  readonly admission = new SemaphoreSlim(2);
  readonly warehouse: string;

  readonly eventKitHelper: string;
  readonly #background: BackgroundWatch;

  // directory: the store's, whose settings tell every process what changed.
  constructor(
    directory: string,
    parser: () => DocumentParser,
    warehouse: string,
    eventKitHelper: string,
    background: BackgroundWatch,
  ) {
    this.#directory = directory;
    this.#parser = parser;
    this.warehouse = warehouse;
    this.eventKitHelper = eventKitHelper;
    this.#background = background;
  }

  get documentParser(): DocumentParser {
    return this.#parser();
  }

  readonly home = homedir();

  readonly env = process.env;

  // The CLI's configuration folder, which holds the Google client and the
  // session it signs in.
  readonly #config = join(
    process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'),
    'context-compiler',
  );

  readonly googleClient = new GoogleClientFile(this.#config);

  async google(scopes: readonly string[]): Promise<GoogleRequester> {
    return googleSession({
      ...(await this.googleClient.read()),
      scopes,
      directory: this.#config,
      clock: globalThis,
      openBrowser: this.#background.runsHere
        ? this.#consentInTerminal
        : openBrowser,
    });
  }

  // Signs in for all that the connectors read from Google, unless a stored
  // sign-in still covers it. A copy of the scopes lives in the Calendar
  // connector, the only one that reads from Google: change both.
  async signInToGoogle(signal: AbortSignal): Promise<void> {
    await untilAborted(
      this.google([GOOGLE_DRIVE_READONLY_SCOPE, GMAIL_READONLY_SCOPE]),
      signal,
    );
  }

  // The background watch cannot show Google's consent page, so it never waits
  // for an answer nobody gives. It tells that the sign-in must be set up again.
  readonly #consentInTerminal = async (): Promise<never> => {
    using settings = new Settings(this.#directory);
    settings.tell({ kind: 'setup' });
    throw new Error(
      'Google asks for your consent, which the background watch cannot show. Run sync --connector calendar in a terminal to sign in.',
    );
  };
}
