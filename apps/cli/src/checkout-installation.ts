import { fileURLToPath } from 'node:url';

import { Client } from '@zukhruf/tcc';

import type { HostModule } from '@workspace/connector-manifest/host-modules';
import { OpenFolders } from '@workspace/connector-manifest/open-folders';
import { userConnectors } from '@workspace/connector-manifest/user-connectors';
import type { UserFolders } from '@workspace/connector-manifest/user-folders';
import { type Helper, Installation, type Job } from '@workspace/imports';

const helpers: Record<Helper, string> = {
  'vision-worker': '@eltjs/source-apple-macos/vision-worker',
  'transcribe-local': '@eltjs/transcription-local/transcribe-local',
  'eventkit-helper': '@eltjs/sdk-apple-eventkit/eventkit-helper',
  'power-events': '@zukhruf/powerd/helper',
};

// This CLI as node runs it from a checkout: launchd runs node with the entry
// script, so macOS charges the job's reads to node.
export class CheckoutInstallation extends Installation {
  readonly #entry: string;

  readonly grantee = Client.executable(process.execPath);

  // entry: the CLI's entry script, which the job runs as this process does.
  constructor(entry: string) {
    super();
    this.#entry = entry;
  }

  job(args: readonly string[]): Job {
    return { ProgramArguments: [process.execPath, this.#entry, ...args] };
  }

  helper(name: Helper): string {
    return fileURLToPath(import.meta.resolve(helpers[name]));
  }

  hostModule({ specifier }: HostModule): string {
    return import.meta.resolve(specifier);
  }

  async userFolders(): Promise<UserFolders> {
    return new OpenFolders([userConnectors]);
  }
}
