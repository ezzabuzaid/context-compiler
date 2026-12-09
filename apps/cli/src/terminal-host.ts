import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SemaphoreSlim } from '@zukhruf/async';

import type { DocumentParser } from '@eltjs/elt';
import { type GoogleRequester, googleSession } from '@eltjs/google-auth';
import type { ConnectorHost } from '@workspace/connector/connector';

import { GoogleClientFile } from './google-client-file.ts';

// The CLI as the host of the connectors: Google content is read with the
// user's own OAuth client, from the CLI's configuration folder.
export class TerminalHost implements ConnectorHost {
  readonly #parser: () => DocumentParser;
  readonly clock = globalThis;
  // One pass of a Calendar-sized stream needs 375 to 450 MB of heap, and a
  // watch of every connector at once exhausted it (#2714), so the process
  // runs two passes at a time.
  readonly admission = new SemaphoreSlim(2);
  readonly warehouse: string;

  constructor(parser: () => DocumentParser, warehouse: string) {
    this.#parser = parser;
    this.warehouse = warehouse;
  }

  get documentParser(): DocumentParser {
    return this.#parser();
  }

  readonly home = homedir();

  readonly env = process.env;

  readonly eventKitHelper = fileURLToPath(
    import.meta.resolve('@eltjs/sdk-apple-eventkit/eventkit-helper'),
  );

  // The CLI's configuration folder, which holds the Google client and the
  // session it signs in.
  readonly #config = join(
    process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'),
    'context-compiler',
  );

  readonly #googleClient = new GoogleClientFile(this.#config);

  async google(scopes: readonly string[]): Promise<GoogleRequester> {
    return googleSession({
      ...(await this.#googleClient.read()),
      scopes,
      directory: this.#config,
      clock: globalThis,
    });
  }
}
