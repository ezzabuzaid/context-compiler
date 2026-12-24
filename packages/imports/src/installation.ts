import type { Client } from '@zukhruf/tcc';

// The programs this CLI starts beside itself.
export type Helper =
  'vision-worker' | 'transcribe-local' | 'eventkit-helper' | 'power-events';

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
}
