import { mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { atomicWrite, isErrno } from '@zukhruf/fs';
import { z } from 'zod';

import { storedGoogleGrant } from '@eltjs/google-auth';
import {
  GMAIL_READONLY_SCOPE,
  GOOGLE_DRIVE_READONLY_SCOPE,
} from '@eltjs/google-auth/scopes';

export type GoogleClient = {
  readonly clientId: string;
  readonly clientSecret: string;
};

// The CLI's configuration folder, which holds the Google client and the
// session it signs in.
export const googleDirectory = join(
  process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'),
  'context-compiler',
);

// All that the connectors read from Google. A copy of the scopes lives in the
// Calendar connector, the only one that reads from Google: change both.
export const googleScopes = [GOOGLE_DRIVE_READONLY_SCOPE, GMAIL_READONLY_SCOPE];

const jsonText = z.string().transform((text, context): unknown => {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    context.addIssue({ code: 'custom', message: error.message });
    return z.NEVER;
  }
});

const clientFile = jsonText.pipe(
  z.object({
    installed: z.object({ client_id: z.string(), client_secret: z.string() }),
  }),
);

// The file is not there, or holds no OAuth client of a Desktop app.
class NoGoogleClientError extends Error {
  override name = 'NoGoogleClientError';
}

// The client in a file as Google Cloud Console downloads a Desktop client:
// {"installed":{"client_id","client_secret",…}}, the file gws keeps as
// ~/.config/gws/client_secret.json.
export async function readGoogleClient(file: string): Promise<GoogleClient> {
  const client = clientFile.safeParse(await readFile(file, 'utf8'));
  if (!client.success)
    throw new NoGoogleClientError(
      `${file} holds no Desktop OAuth client. Download the JSON of an OAuth client ID of type Desktop app from Google Cloud Console › APIs & Services › Credentials.`,
    );
  const { installed } = client.data;
  return {
    clientId: installed.client_id,
    clientSecret: installed.client_secret,
  };
}

// The user's own Google OAuth client. It is read on each sign-in.
export class GoogleClientFile {
  readonly #directory: string;
  readonly #path: string;

  // directory: the CLI's configuration folder.
  constructor(directory: string) {
    this.#directory = directory;
    this.#path = join(directory, 'client_secret.json');
  }

  async read(): Promise<GoogleClient> {
    try {
      return await readGoogleClient(this.#path);
    } catch (error) {
      if (!isErrno(error, 'ENOENT')) throw error;
      throw new NoGoogleClientError(
        `Calendar's Drive and Gmail attachments need your Google OAuth client in ${this.#path}. In Google Cloud Console › APIs & Services › Credentials, create an OAuth client ID of type Desktop app in a project with the Drive and Gmail APIs enabled, download its JSON and save it as ${this.#path}.`,
        { cause: error },
      );
    }
  }

  // Keeps the client, in place of the one before, for its owner only.
  async save({ clientId, clientSecret }: GoogleClient): Promise<void> {
    await mkdir(this.#directory, { recursive: true, mode: 0o700 });
    await atomicWrite(
      this.#path,
      JSON.stringify({
        installed: { client_id: clientId, client_secret: clientSecret },
      }),
      { clock: globalThis, mode: 0o600 },
    );
  }
}

const lastAnswer = jsonText.pipe(
  z.object({
    clientId: z.string(),
    answer: z.enum(['accepted', 'sign-in refused', 'client refused']),
  }),
);

type Answer = z.infer<typeof lastAnswer>['answer'];

// The user's Google sign-in with the client that is kept: the stored one, and
// what Google answered the last time that a process of this CLI used it. The
// answer is kept because the stored one does not have it: only a request to
// Google tells whether Google still accepts it.
export class GoogleSignIn {
  readonly #client = new GoogleClientFile(googleDirectory);
  readonly #path = join(googleDirectory, 'google-answer.json');

  // How the sign-in is, with no request to Google. signed-in: one is stored,
  // and Google has not refused it since. no-client: there is no client, or Google
  // refuses it, so only another client, or its new secret, can sign in.
  // signed-out: no stored sign-in of the client covers googleScopes. expired:
  // one does, but Google no longer accepts it.
  async state(): Promise<'signed-in' | 'no-client' | 'signed-out' | 'expired'> {
    let client: GoogleClient;
    try {
      client = await this.#client.read();
    } catch (error) {
      if (error instanceof NoGoogleClientError) return 'no-client';
      throw error;
    }
    const last = await this.#lastAnswer(client);
    if (last === 'client refused') return 'no-client';
    if (!(await this.#isStored(client))) return 'signed-out';
    return last === 'sign-in refused' ? 'expired' : 'signed-in';
  }

  async accepted(client: GoogleClient): Promise<void> {
    await this.#save(client, 'accepted');
  }

  async clientRefused(client: GoogleClient): Promise<void> {
    await this.#save(client, 'client refused');
  }

  // Google no longer accepts the stored sign-in of this client, if there is one:
  // it asks for the user's consent, or refused a session that was open.
  async signInRefused(client: GoogleClient): Promise<void> {
    if (await this.#isStored(client))
      await this.#save(client, 'sign-in refused');
  }

  async #isStored({ clientId }: GoogleClient): Promise<boolean> {
    const { kind } = await storedGoogleGrant({
      clientId,
      scopes: googleScopes,
      directory: googleDirectory,
    });
    return kind === 'stored';
  }

  // undefined: none for this client.
  async #lastAnswer({ clientId }: GoogleClient): Promise<Answer | undefined> {
    let text: string;
    try {
      text = await readFile(this.#path, 'utf8');
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return undefined;
      throw error;
    }
    const last = lastAnswer.safeParse(text);
    return last.success && last.data.clientId === clientId
      ? last.data.answer
      : undefined;
  }

  async #save({ clientId }: GoogleClient, answer: Answer): Promise<void> {
    await atomicWrite(this.#path, JSON.stringify({ clientId, answer }), {
      clock: globalThis,
      mode: 0o600,
    });
  }
}
