import { readFileSync, realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { ConnectorLock } from './connector-lock.ts';

export type Locked = {
  readonly folder: string;
  readonly lock: ConnectorLock;
};

// Loads the modules of approved connector folders only as they were
// approved. A file is read once, checked against its lock, and those bytes
// run, so a file that changes after the check never runs (time of check to
// time of use). A module of the folder may import other files of the folder,
// Node's built-in modules and the host modules; any other import fails.
export class LockedModules {
  readonly #folders = new Map<string, Locked>();

  // hostModules: the URLs the host resolves its host modules to.
  constructor(hostModules: ReadonlySet<string>) {
    registerHooks({
      resolve: (specifier, context, nextResolve) => {
        const resolved = nextResolve(specifier, context);
        const parent =
          context.parentURL === undefined
            ? undefined
            : this.#locked(context.parentURL);
        if (
          parent === undefined ||
          resolved.url.startsWith('node:') ||
          this.#locked(resolved.url) === parent ||
          hostModules.has(resolved.url)
        )
          return resolved;
        throw new Error(
          `${specifier} is outside the approved folder ${parent.folder}.`,
        );
      },
      load: (url, context, nextLoad) => {
        const locked = this.#locked(url);
        if (locked === undefined) return nextLoad(url, context);
        const path = fileURLToPath(new URL(url));
        const bytes = this.read(locked, path);
        // Node tells the format; the source is the bytes that were checked.
        const { format } = nextLoad(url, context);
        return { format, source: bytes, shortCircuit: true };
      },
    });
  }

  // Node loads a module at its real path, so the folder is kept at its real
  // path too: a folder reached through a symbolic link, as /var is on macOS,
  // would otherwise never match and load unchecked.
  add(folder: string, lock: ConnectorLock): Locked {
    const locked = { folder: realpathSync(folder), lock };
    this.#folders.set(`${pathToFileURL(locked.folder).href}/`, locked);
    return locked;
  }

  // The approved bytes of a file in a locked folder.
  read({ folder, lock }: Locked, path: string): Buffer {
    const bytes = readFileSync(path);
    if (!lock.matches(relative(folder, path), bytes))
      throw new Error(`${path} is not as it was approved.`);
    return bytes;
  }

  #locked(url: string): Locked | undefined {
    const file = url.split(/[?#]/, 1)[0] ?? url;
    for (const [prefix, locked] of this.#folders)
      if (file.startsWith(prefix)) return locked;
    return undefined;
  }
}
