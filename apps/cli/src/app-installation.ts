import { dirname, join } from 'node:path';

import { Client } from '@zukhruf/tcc';

import type { HostModule } from '@workspace/connector-manifest/host-modules';

import { appBundle } from './app-bundle.ts';
import { type Helper, Installation, type Job } from './installation.ts';

// This CLI as Context Compiler.app: its executable embeds every module, so
// launchd runs the executable itself and macOS charges the job's reads to the
// app, which keeps its grant across rebuilds signed by the same team.
export class AppInstallation extends Installation {
  // Contents of the bundle, beside MacOS where the executable is.
  readonly #contents = dirname(dirname(process.execPath));

  readonly grantee = Client.bundle(dirname(this.#contents));

  job(args: readonly string[]): Job {
    return {
      ProgramArguments: [process.execPath, ...args],
      AssociatedBundleIdentifiers: appBundle.identifier,
    };
  }

  helper(name: Helper): string {
    return join(this.#contents, 'Helpers', name);
  }

  // The build makes each host module an entry beside this module.
  hostModule({ file }: HostModule): string {
    return new URL(`./${file}.mjs`, import.meta.url).href;
  }
}
