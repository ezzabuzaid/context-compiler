import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Command as Declaration } from 'commander';
import { z } from 'zod';

import { lockFolder } from '@workspace/connector-manifest/connector-lock';
import { readManifest } from '@workspace/connector-manifest/connector-manifest';
import {
  userConnectorLocks,
  userConnectors,
} from '@workspace/connector-manifest/user-connectors';
import type { Imports } from '@workspace/imports';

import type { ConnectorApprovals } from '../connector-approvals.ts';
import { Command, type Output } from './command.ts';

// Approves one of the user's connector folders as its files are now, so the
// app loads it with its privacy access. macOS asks the user to authenticate
// first. A later change to a module it loads, or a new one, needs a new approval.
export class ApproveCommand extends Command {
  readonly name = 'approve';
  readonly summary =
    'Approve your connector in a folder of Connectors, as its files are now';

  readonly #approvals: ConnectorApprovals;

  constructor(
    imports: Imports,
    signal: AbortSignal,
    approvals: ConnectorApprovals,
  ) {
    super(imports, signal);
    this.#approvals = approvals;
  }

  protected configure(declaration: Declaration): void {
    declaration.argument(
      '<folder>',
      `a folder in ${userConnectors}, by its name`,
    );
  }

  protected async run(declaration: Declaration): Promise<Output> {
    const name = z.string().parse(declaration.processedArgs[0]);
    const folder = join(userConnectors, name);
    const manifest = readManifest(folder);
    if (manifest === undefined)
      throw new Error(`${folder} holds no connector.`);
    const lock = lockFolder(folder);
    mkdirSync(userConnectorLocks, { recursive: true });
    writeFileSync(
      join(userConnectorLocks, `${name}.json`),
      `${JSON.stringify(lock, null, 2)}\n`,
    );
    await this.#approvals.approve(name, lock.digest);
    return {
      data: { folder, connector: manifest.name, digest: lock.digest },
      text: () =>
        `Approved ${manifest.title} in ${folder}. It loads at the next start of the app.`,
    };
  }
}
