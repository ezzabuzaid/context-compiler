import { homedir } from 'node:os';

import { SemaphoreSlim } from '@zukhruf/async';

import type { DocumentParser } from '@eltjs/elt';
import {
  GoogleRefusalError,
  type GoogleRequester,
  googleSession,
  openBrowser,
} from '@eltjs/google-auth';
import {
  type ConnectorHost,
  GoogleSignInMissingError,
  refusesGoogleSession,
} from '@workspace/connector/connector';
import type { BackgroundWatch } from '@workspace/imports';
import { Settings } from '@workspace/settings';

import {
  type GoogleClient,
  GoogleClientFile,
  GoogleSignIn,
  googleDirectory,
  googleScopes,
  readGoogleClient,
} from './google-client-file.ts';

// What Google's OAuth errors call a client whose secret is wrong, and one that
// was deleted.
const clientRefusals: readonly (string | undefined)[] = [
  'invalid_client',
  'deleted_client',
];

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

  readonly #googleClient = new GoogleClientFile(googleDirectory);
  readonly #googleSignIn = new GoogleSignIn();

  readonly google = {
    session: (scopes: readonly string[]) => this.#connectorSession(scopes),
    signedIn: async () => (await this.#googleSignIn.state()) === 'signed-in',
  };

  // A session that cannot open lacks a sign-in when status then says so, whether
  // there is no client, or nobody gave the consent that Google asked for.
  async #connectorSession(scopes: readonly string[]): Promise<GoogleRequester> {
    try {
      return await this.#tellingRefusal(() => this.#keptSession(scopes, {}));
    } catch (error) {
      if (await this.google.signedIn()) throw error;
      throw new GoogleSignInMissingError(
        Error.isError(error) ? error.message : String(error),
        { cause: error },
      );
    }
  }

  // Signs in for all that the connectors read from Google, unless a stored
  // sign-in still covers it. clientFile: the client to sign in with, which is
  // kept in place of the one before once Google accepts it; undefined: the one
  // that is kept. It sends one hint when it works, also when it changed nothing,
  // and when it is refused only if status now shows the sign-in differently.
  async signInToGoogle(
    clientFile: string | undefined,
    signal: AbortSignal,
  ): Promise<void> {
    await this.#tellingRefusal(() => this.#signIn(clientFile, signal));
    this.#tellSetup();
  }

  async #signIn(
    clientFile: string | undefined,
    signal: AbortSignal,
  ): Promise<void> {
    if (clientFile === undefined) {
      await this.#keptSession(googleScopes, { signal });
      return;
    }
    const client = await readGoogleClient(clientFile);
    await this.#session(client, googleScopes, { signal });
    await this.#googleClient.save(client);
  }

  // Sends one hint when the work fails and status then shows the sign-in
  // differently.
  async #tellingRefusal<T>(work: () => Promise<T>): Promise<T> {
    const before = await this.#googleSignIn.state();
    try {
      return await work();
    } catch (error) {
      if ((await this.#googleSignIn.state()) !== before) this.#tellSetup();
      throw error;
    }
  }

  #tellSetup(): void {
    using settings = new Settings(this.#directory);
    settings.tell({ kind: 'setup' });
  }

  // With the client that is kept.
  async #keptSession(
    scopes: readonly string[],
    stop: { readonly signal?: AbortSignal },
  ): Promise<GoogleRequester> {
    const client = await this.#googleClient.read();
    try {
      return await this.#session(client, scopes, stop);
    } catch (error) {
      await this.#keepRefusal(client, error);
      throw error;
    }
  }

  // Keeps for status what the error says of the client or of its sign-in, when
  // Google refused one of them.
  async #keepRefusal(client: GoogleClient, error: unknown): Promise<void> {
    if (
      error instanceof GoogleRefusalError &&
      clientRefusals.includes(error.code)
    )
      await this.#googleSignIn.clientRefused(client);
    else if (refusesGoogleSession(error))
      await this.#googleSignIn.signInRefused(client);
  }

  async #session(
    client: GoogleClient,
    scopes: readonly string[],
    stop: { readonly signal?: AbortSignal },
  ): Promise<GoogleRequester> {
    const askConsent = this.#background.runsHere
      ? this.#consentInTerminal
      : openBrowser;
    const requester = await googleSession({
      ...client,
      ...stop,
      scopes,
      directory: googleDirectory,
      clock: globalThis,
      openBrowser: async (url) => {
        await this.#googleSignIn.signInRefused(client);
        await askConsent(url);
      },
    });
    await this.#googleSignIn.accepted(client);
    return {
      request: async (options) => {
        try {
          return await requester.request(options);
        } catch (error) {
          return await this.#tellingRefusal(async () => {
            await this.#keepRefusal(client, error);
            throw error;
          });
        }
      },
    };
  }

  // The background watch cannot show Google's consent page, so it never waits
  // for an answer nobody gives.
  readonly #consentInTerminal = async (): Promise<never> => {
    throw new Error(
      'Google asks for your consent, which the background watch cannot show. Run sync --connector calendar in a terminal to sign in.',
    );
  };
}
