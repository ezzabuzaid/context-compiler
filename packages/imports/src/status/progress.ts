import type { PassPhases } from '@workspace/settings';

import type { Progress } from '../lines/connectors.ts';

// What the pass of a connector does now, or null when none runs. running: when
// each of its passes that runs started. saved: the phases that the process of a
// pass saved last. They stay after that pass, so they are told only while it is
// one of those that run.
export function readProgress(
  running: readonly string[],
  saved: PassPhases | undefined,
): Progress | null {
  if (running.length === 0) return null;
  if (
    saved === undefined ||
    !running.includes(saved.passStartedAt.toISOString())
  )
    return { kind: 'unreported' };
  const { done, now, later } = saved;
  return { kind: 'phases', done, now, later };
}
