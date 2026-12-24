import { hash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

import { z } from 'zod';

const lockSchema = z.strictObject({
  files: z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/)),
});

// The files of a user connector's folder as the user approved them: the
// SHA-256 of each file, and one digest over all of them, which the approval
// stores. A module of the folder loads only when its bytes match, as a lock
// file's integrity field or a browser's Subresource Integrity works.
export class ConnectorLock {
  readonly #files: ReadonlyMap<string, string>;
  readonly digest: string;

  // files: the SHA-256 of each file, by its path in the folder.
  constructor(files: Iterable<[string, string]>) {
    this.#files = new Map(
      [...files].sort(([a], [b]) => compareCodeUnits(a, b)),
    );
    this.digest = hash('sha256', JSON.stringify([...this.#files]), 'hex');
  }

  static parse(text: string): ConnectorLock {
    return new ConnectorLock(
      Object.entries(lockSchema.parse(JSON.parse(text)).files),
    );
  }

  toJSON(): z.infer<typeof lockSchema> {
    return { files: Object.fromEntries(this.#files) };
  }

  // Whether these are the approved bytes of the file at this path in the
  // folder.
  matches(path: string, bytes: Uint8Array): boolean {
    return this.#files.get(path) === hash('sha256', bytes, 'hex');
  }
}

// Locks every file in the folder, at any depth, as it is now. A symbolic link
// fails: what it names is outside what the user looked at.
export function lockFolder(folder: string): ConnectorLock {
  const files: [string, string][] = [];
  for (const entry of readdirSync(folder, {
    recursive: true,
    withFileTypes: true,
  })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isSymbolicLink())
      throw new Error(`${path} is a symbolic link, which cannot be approved.`);
    if (entry.isFile())
      files.push([
        relative(folder, path),
        hash('sha256', readFileSync(path), 'hex'),
      ]);
  }
  return new ConnectorLock(files);
}

// Not localeCompare: the digest must not depend on the machine's locale.
function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
