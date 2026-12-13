import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import type { ConnectorManifest } from './connector-manifest.ts';

// The folders that hold the user's own connectors, one connector each, and
// how a host admits the connector in a folder.
export abstract class UserFolders {
  readonly #roots: readonly string[];

  constructor(roots: readonly string[]) {
    this.#roots = roots;
  }

  // What each root holds, root by root and by name within a root; a root
  // that does not exist yet holds none.
  *folders(): Generator<string> {
    for (const root of this.#roots) {
      let names: string[];
      try {
        names = readdirSync(root).sort();
      } catch (error) {
        if (Error.isError(error) && 'code' in error && error.code === 'ENOENT')
          continue;
        throw error;
      }
      for (const name of names) yield join(root, name);
    }
  }

  // The folder's manifest, ready to load; undefined when the folder holds no
  // connector.
  abstract read(folder: string): ConnectorManifest | undefined;
}
