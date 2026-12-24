import { dirname, join } from 'node:path';

import { Client } from '@zukhruf/tcc';

import { ApprovedFolders } from '@workspace/connector-manifest/approved-folders';
import {
  type HostModule,
  hostModules,
} from '@workspace/connector-manifest/host-modules';
import { LockedModules } from '@workspace/connector-manifest/locked-modules';
import {
  userConnectorLocks,
  userConnectors,
} from '@workspace/connector-manifest/user-connectors';
import type { UserFolders } from '@workspace/connector-manifest/user-folders';
import { type Helper, Installation, type Job } from '@workspace/imports';

import { appBundle, bundledHelpers } from './app-bundle.ts';
import { ConnectorApprovals } from './connector-approvals.ts';

// This CLI inside Context Compiler.app, at Contents/MacOS/context-compiler
// beside the app's Electron executable. Its single executable embeds every
// module, so launchd runs it directly, and macOS charges the job's reads to
// the app. The CLI is signed with the app's identifier and team, so the app's
// one grant covers it and stays across rebuilds.
export class AppInstallation extends Installation {
  // One for the process: each one hooks every module load until the process
  // ends, and an earlier one would refuse a folder that was approved again.
  readonly #modules = new LockedModules(
    new Set(hostModules.map((module) => this.hostModule(module))),
  );

  // Contents of the bundle, beside MacOS where this CLI is.
  readonly #contents = dirname(dirname(process.execPath));

  readonly grantee = Client.bundle(dirname(this.#contents));

  readonly approvals = new ConnectorApprovals(
    join(
      this.#contents,
      'Helpers/Context Compiler Approvals.app/Contents/MacOS/Context Compiler Approvals',
    ),
  );

  job(args: readonly string[]): Job {
    return {
      ProgramArguments: [process.execPath, ...args],
      AssociatedBundleIdentifiers: appBundle.identifier,
    };
  }

  helper(name: Helper): string {
    return join(this.#contents, 'Helpers', bundledHelpers[name]);
  }

  // The build makes each host module an entry beside this module.
  hostModule({ file }: HostModule): string {
    return new URL(`./${file}.mjs`, import.meta.url).href;
  }

  // A user's connector runs with the app's privacy access, so only one the
  // user approved loads, and only as approved.
  async userFolders(): Promise<UserFolders> {
    return new ApprovedFolders(
      [userConnectors],
      await this.approvals.list(),
      userConnectorLocks,
      this.#modules,
    );
  }
}
