import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { z } from 'zod';

const run = promisify(execFile);

const listed = z.record(
  z.string().regex(/^[a-z][a-z0-9-]*$/),
  z.string().regex(/^[0-9a-f]{64}$/),
);

// The user's approvals of their connector folders, which the app's signed
// approvals helper keeps in the data protection keychain: only programs
// signed with the app's keychain group reach them, so no other program of the
// user can forge one. The helper asks the user to authenticate before it
// stores one, since any program can start it.
export class ConnectorApprovals {
  readonly #helper: string;

  constructor(helper: string) {
    this.#helper = helper;
  }

  // The approved lock digest of each folder, by folder name.
  async list(): Promise<ReadonlyMap<string, string>> {
    const { stdout } = await run(this.#helper, ['list']);
    return new Map(Object.entries(listed.parse(JSON.parse(stdout))));
  }

  async approve(name: string, digest: string): Promise<void> {
    await run(this.#helper, ['approve', name, digest]);
  }
}
