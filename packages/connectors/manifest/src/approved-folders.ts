import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { ConnectorLock } from './connector-lock.ts';
import { ConnectorManifest, readManifest } from './connector-manifest.ts';
import type { LockedModules } from './locked-modules.ts';
import { UserFolders } from './user-folders.ts';

// The user's connectors as an app that holds privacy access loads them: a
// connector's code runs with that access, so another program of the user
// must not be able to add or change one (#8029). A folder loads only when the
// user approved it, by its name, and each module it loads, and its package.json,
// only as approved. A file that no module loads, such as a preset, does not
// run, so it is not checked.
export class ApprovedFolders extends UserFolders {
  readonly #approvals: ReadonlyMap<string, string>;
  readonly #locks: string;
  readonly #modules: LockedModules;

  // approvals: the digest of the lock the user approved, by folder name.
  // locks: the folder that holds each approved folder's lock, as <name>.json.
  constructor(
    roots: readonly string[],
    approvals: ReadonlyMap<string, string>,
    locks: string,
    modules: LockedModules,
  ) {
    super(roots);
    this.#approvals = approvals;
    this.#locks = locks;
    this.#modules = modules;
  }

  read(folder: string): ConnectorManifest | undefined {
    // Reading a manifest runs no code, so a folder that declares no
    // connector needs no approval.
    if (readManifest(folder) === undefined) return undefined;
    const name = basename(folder);
    const approved = this.#approvals.get(name);
    if (approved === undefined)
      throw new Error(`The connector folder ${name} is not approved.`);
    // The digest of the approval proves the lock file: another program can
    // write the file, but not the approval.
    const lock = ConnectorLock.parse(
      readFileSync(join(this.#locks, `${name}.json`), 'utf8'),
    );
    if (lock.digest !== approved)
      throw new Error(`The lock of ${name} is not the one that was approved.`);
    const locked = this.#modules.add(folder, lock);
    const text = this.#modules
      .read(locked, join(locked.folder, 'package.json'))
      .toString('utf8');
    return ConnectorManifest.parse(
      locked.folder,
      text,
      (entry) => import(pathToFileURL(entry).href),
    );
  }
}
