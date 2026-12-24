import type { WallClock } from '@zukhruf/async';

// The steps of a stop on stderr, one line each with its time, so the log of
// the background watch names the step that held a stop launchd ended with
// SIGKILL at the job's ExitTimeOut (#9491). Nothing shows until a stop begins.

// A plain boolean; the lint refuses a module-level let.
const stop = { began: false };

// A stop began: the process received a termination signal or crashed, or the
// watch ended for a failure. Only the first cause shows.
export function stopBegan(cause: unknown, clock: WallClock): void {
  if (stop.began) return;
  stop.began = true;
  write(`stop began: ${describe(cause)}`, clock);
}

// A step of the stop that began; before one began, nothing.
export function stopStep(step: string, clock: WallClock): void {
  if (stop.began) write(step, clock);
}

export function describe(cause: unknown): string {
  return Error.isError(cause) ? cause.message : String(cause);
}

function write(line: string, clock: WallClock): void {
  process.stderr.write(`${new Date(clock.Date.now()).toISOString()} ${line}\n`);
}
