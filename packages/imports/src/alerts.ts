import type { WallClock } from '@zukhruf/async';

import type { Settings } from '@workspace/settings';

import type { Status } from './lines/connectors.ts';

type LastingProblems = AsyncDisposable & {
  // A pass ended, or the settings changed: a connector was turned on or off, or
  // could not start a pass, or now can.
  changed(): void;
};

// Looks for the problems that last longer than the user's limit, until
// disposed. The process that keeps the imports current does so, as the one
// with a clock for them. None is found yet.
export function followProblems(
  _settings: Settings,
  _status: (signal: AbortSignal) => Promise<Status>,
  _clock: WallClock,
): LastingProblems {
  return {
    changed() {},
    async [Symbol.asyncDispose]() {},
  };
}
