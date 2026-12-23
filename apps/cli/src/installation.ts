import type { Client } from '@zukhruf/tcc';

import type { HostModule } from '@workspace/connector-manifest/host-modules';
import type { UserFolders } from '@workspace/connector-manifest/user-folders';

// The programs this CLI starts beside itself.
export type Helper =
  'vision-worker' | 'transcribe-local' | 'eventkit-helper' | 'power-events';

// The name of each helper in Context Compiler.app's Contents/Helpers. Vision
// keys its compiled-model cache by the executable's name, so elt's own
// vision-worker, signed differently, would evict the app's model under the
// same name and fail its next load (#3868).
export const bundledHelpers: Record<Helper, string> = {
  'vision-worker': 'context-compiler-vision-worker',
  'transcribe-local': 'transcribe-local',
  'eventkit-helper': 'eventkit-helper',
  'power-events': 'zukhruf-power-events',
};

// The keys of the launchd job that runs this CLI.
export type Job = {
  ProgramArguments: [string, ...string[]];
  AssociatedBundleIdentifiers?: string;
};

// Where this CLI's parts are and what runs it: a checkout, whose built files
// node runs, or Context Compiler.app, whose signed CLI single executable
// embeds them.
export abstract class Installation {
  // The program macOS charges a launchd job's reads to, which the user gives
  // Full Disk Access.
  abstract readonly grantee: Client;

  // What launchd runs for this CLI with these arguments.
  abstract job(args: readonly string[]): Job;

  // The path of a helper program.
  abstract helper(name: Helper): string;

  // The URL a connector's import of a host module resolves to.
  abstract hostModule(module: HostModule): string;

  // How this installation admits the user's own connectors.
  abstract userFolders(): Promise<UserFolders>;
}
