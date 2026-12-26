import {
  BackgroundService,
  Latch,
  type WallClock,
  untilAborted,
} from '@zukhruf/async';

import type { Permission } from '@workspace/connector/connector';
import type { Problem, Settings } from '@workspace/settings';

import type { ConnectorStatus, Status } from './lines/connectors.ts';

type LastingProblems = AsyncDisposable & {
  // A pass ended, or the settings changed: a connector was turned on or off, or
  // could not start a pass, or now can.
  changed(): void;
};

// syncing: a new pass runs of each connector that has the problem.
type Failing = { readonly since: string; readonly syncing: boolean };

// Compares the problems with the user's limit after each change, and raises or
// clears their alerts in the settings, until disposed. The process that keeps
// the imports current does so, as the one with a clock for them. It sets no
// timer: a problem that comes to its limit is raised at the next change, so
// when no import runs a pass any more, nothing is raised or cleared. Changes
// that come while it reads the status cost one more read.
export function followProblems(
  settings: Settings,
  status: (signal: AbortSignal) => Promise<Status>,
  clock: WallClock,
): LastingProblems {
  // Opens at the first change that no read has started after.
  let change = new Latch();
  const following = BackgroundService.start(async (signal) => {
    for (;;) {
      await untilAborted(change.wait(), signal);
      change = new Latch();
      try {
        const read = await status(signal);
        // Without the warehouse nobody knows how the passes went, so the alerts
        // stay as they are.
        if (read.warehouse === 'reachable')
          settings.alerts.compare(
            problems(read.connectors, settings.alerts.raised()),
            new Date(clock.Date.now()),
          );
      } catch (error) {
        signal.throwIfAborted();
        process.emitWarning('The lasting problems could not be looked for', {
          type: 'AlertsWarning',
          code: 'CONTEXT_COMPILER_ALERTS',
          detail: Error.isError(error) ? error.message : String(error),
        });
      }
    }
  });
  return {
    changed: () => change.open(),
    [Symbol.asyncDispose]: () => following[Symbol.asyncDispose](),
  };
}

// Each connector that is on and does not load completely, and since when. The
// connectors that fail for one missing permission are one problem, that
// permission's, since the first of them failed. A pass that still runs may end
// the problem, as the first one after a sleep does, and its end causes a look:
// so a problem of syncing connectors alone counts only while its alert is
// raised already.
function problems(
  connectors: readonly ConnectorStatus[],
  raised: readonly Problem[],
) {
  const found: (Problem & Failing)[] = [];
  const missing = new Map<Permission, Failing>();
  for (const connector of connectors) {
    if (connector.kind === 'off') continue;
    const syncing = connector.state.kind === 'syncing';
    const state = syncing ? connector.state.before : connector.state;
    if (state.kind !== 'failed' && state.kind !== 'partial') continue;
    const { cause, failingSince: since } = state;
    if (cause.kind === 'no-access') {
      const others = missing.get(cause.permission);
      missing.set(cause.permission, {
        // ISO text in UTC sorts as time.
        since:
          others !== undefined && others.since < since ? others.since : since,
        syncing: syncing && (others?.syncing ?? true),
      });
    } else
      found.push({
        kind: 'connector',
        name: connector.connector,
        since,
        syncing,
      });
  }
  for (const [name, failing] of missing)
    found.push({ kind: 'permission', name, ...failing });
  return found.filter(
    ({ kind, name, syncing }) =>
      !syncing ||
      raised.some((alert) => alert.kind === kind && alert.name === name),
  );
}
