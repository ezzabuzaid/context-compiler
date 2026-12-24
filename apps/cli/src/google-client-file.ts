import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { z } from 'zod';

const clientFile = z
  .string()
  .transform((text, context): unknown => {
    try {
      return JSON.parse(text);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      context.addIssue({ code: 'custom', message: error.message });
      return z.NEVER;
    }
  })
  .pipe(
    z.object({
      installed: z.object({ client_id: z.string(), client_secret: z.string() }),
    }),
  );

function parseClient(path: string, text: string): z.infer<typeof clientFile> {
  const client = clientFile.safeParse(text);
  if (!client.success)
    throw new Error(
      `${path} holds no Desktop OAuth client. Download the JSON of an OAuth client ID of type Desktop app from Google Cloud Console › APIs & Services › Credentials.`,
    );
  return client.data;
}

// The user's own Google OAuth client, as Google Cloud Console downloads a
// Desktop client: {"installed":{"client_id","client_secret",…}}, the file gws
// keeps as ~/.config/gws/client_secret.json. It is read on each sign-in.
export class GoogleClientFile {
  readonly path: string;

  // directory: the CLI's configuration folder.
  constructor(directory: string) {
    this.path = join(directory, 'client_secret.json');
  }

  async read(): Promise<{ clientId: string; clientSecret: string }> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch (error) {
      if (Error.isError(error) && 'code' in error && error.code === 'ENOENT')
        throw new Error(
          `Calendar's Drive and Gmail attachments need your Google OAuth client in ${this.path}. In Google Cloud Console › APIs & Services › Credentials, create an OAuth client ID of type Desktop app in a project with the Drive and Gmail APIs enabled, download its JSON and save it as ${this.path}.`,
          { cause: error },
        );
      throw error;
    }
    const { installed } = parseClient(this.path, text);
    return {
      clientId: installed.client_id,
      clientSecret: installed.client_secret,
    };
  }

  // Keeps a copy of the client in file, in place of the one before, for its
  // owner only.
  async save(file: string): Promise<void> {
    const text = await readFile(file, 'utf8');
    parseClient(file, text);
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    await writeFile(this.path, text, { mode: 0o600 });
  }
}
