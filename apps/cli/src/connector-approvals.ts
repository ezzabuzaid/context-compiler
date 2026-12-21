import { Command, ExitError } from '@zukhruf/process';
import { z } from 'zod';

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
    const stdout = await this.#run(['list']);
    return new Map(Object.entries(listed.parse(JSON.parse(stdout))));
  }

  async approve(name: string, digest: string): Promise<void> {
    await this.#run(['approve', name, digest]);
  }

  async #run(args: readonly string[]): Promise<string> {
    const run = await new Command(this.#helper, args, {
      name: 'the approvals helper',
      env: process.env,
      clock: globalThis,
    }).run();
    if (run.exitCode !== 0) throw new ExitError('the approvals helper', run);
    return run.stdout;
  }
}
