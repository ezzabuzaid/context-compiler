import type { Instant } from './instant.ts';

// How the last run of the job ended, as launchd tells it.
export type LastExit =
  | { readonly kind: 'code'; readonly code: number }
  | { readonly kind: 'signal'; readonly signal: number }
  // macOS ended it, as it does to free memory.
  | { readonly kind: 'system'; readonly reason: string }
  // It ended, and launchd did not say how.
  | { readonly kind: 'unknown' };

// The job that syncs in the background. log: the path of its log.
export type BackgroundSync =
  | { readonly kind: 'off' }
  // launchd has the job, and its run has not reported yet, which a program that
  // cannot run never does. lastExit null: no run has ended.
  | {
      readonly kind: 'starting';
      readonly lastExit: LastExit | null;
      readonly log: string;
    }
  | { readonly kind: 'running'; readonly since: Instant }
  // since: the first of the starts that failed one after the other.
  | {
      readonly kind: 'crashing';
      readonly since: Instant;
      readonly lastExit: LastExit;
      readonly log: string;
    };
