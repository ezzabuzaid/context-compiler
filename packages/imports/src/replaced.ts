import { rmSync } from 'node:fs';

import { Backoff, type WallClock, delay } from '@zukhruf/async';

import type { FailureType } from '@eltjs/elt';
import type { Connector } from '@workspace/connector/connector';
import type { Selection, Settings } from '@workspace/settings';

import type { FullWakes } from './full-wakes.ts';
import { inWords } from './in-words.ts';
import { owners } from './owners.ts';
import { keepCause } from './pass-causes.ts';

// How long a watch waits before it tries a clear that failed again: a copy of
// retryBackoff in elt's core/pipeline.ts, whose watch installs its sync history
// again with no limit of tries, since nothing else would start it (elt ADR
// 0043). Change both.
const retryBackoff = new Backoff({
  initial: 10_000,
  multiplier: 3,
  max: 30 * 60_000,
  jitter: { kind: 'equal' },
});

// Why the rows of a connector that must go are still there. type: whether that
// can pass by itself, in elt's words.
export type Uncleared = {
  readonly error: Error;
  readonly type: FailureType;
};

// Clears one import of a connector, whose rows must go, for the process that
// owns it: what it loaded, then its folder, then the note that it must go, so
// one that a crash or a failure cuts short is cleared again.
export async function clearOwned(
  settings: Settings,
  connector: Connector,
  replaced: Selection,
  signal: AbortSignal,
): Promise<void> {
  await connector.clear(signal);
  rmSync(settings.directory(replaced), { recursive: true, force: true });
  settings.replaced.cleared(replaced);
}

// Clears each import of a connector whose rows must go, once it owns it. Every
// owner of such an import stops, so the wait for one always ends.
export async function clearReplaced(
  settings: Settings,
  connector: Connector,
  clock: WallClock,
  signal: AbortSignal,
): Promise<void> {
  for (;;) {
    const [replaced] = settings.replaced.of(connector.name);
    if (replaced === undefined) return;
    const directory = settings.directory(replaced);
    await using _owner = await owners(settings, directory, clock).campaign({
      timeout: Number.POSITIVE_INFINITY,
      signal,
    });
    // Another process can have cleared it during the wait.
    const waits = settings.replaced
      .of(connector.name)
      .some((each) => settings.directory(each) === directory);
    if (waits) await clearOwned(settings, connector, replaced, signal);
  }
}

// Clears what must go of a connector, on or off, before it loads next. Gives
// the failure that kept it from that, which status then shows once the
// connector is on: until a later try clears it, nothing of it may load. Once
// signal aborts, it rejects with its reason.
export async function clearBefore(
  settings: Settings,
  connector: Connector,
  clock: WallClock,
  signal: AbortSignal,
  // What the warehouse needs before the first clear.
  prepare: () => Promise<void> = async () => {},
): Promise<Uncleared | undefined> {
  if (settings.replaced.of(connector.name).length === 0) return undefined;
  try {
    await prepare();
    await clearReplaced(settings, connector, clock, signal);
    settings.clearConnectionFailure(settings.selection(connector.name));
    return undefined;
  } catch (cause) {
    signal.throwIfAborted();
    const error = new Error(
      `What ${connector.title} loaded before could not be cleared, so nothing new loads: ${inWords(cause)}`,
      { cause },
    );
    settings.saveConnectionFailure(
      settings.selection(connector.name),
      error.message,
    );
    keepCause(settings, connector, error);
    return { error, type: connector.clearFailureType(cause) };
  }
}

// Clears what must go of a connector as clearBefore does, in the full wakes of
// the Mac, and tries again until it is cleared. uncleared hears each new reason
// of a failure. refused: only a person can heal the failure, so it stopped
// trying, and the next sync, setup, deletion or start of the watch tries it
// again. Once signal aborts, it rejects with its reason.
export async function keepClearing(
  settings: Settings,
  connector: Connector,
  clock: WallClock,
  wakes: FullWakes,
  uncleared: (error: Error) => void,
  signal: AbortSignal,
): Promise<'cleared' | 'refused'> {
  let shown: string | undefined;
  return await wakes.keep(async (wake) => {
    try {
      for (let retries = 0; ; retries += 1) {
        const failure = await clearBefore(settings, connector, clock, wake);
        if (failure === undefined) return 'cleared';
        const { error, type } = failure;
        if (error.message !== shown) uncleared(error);
        shown = error.message;
        if (type === 'config') return 'refused';
        await delay(retryBackoff.duration(retries), { clock, signal: wake });
      }
    } catch (error) {
      if (error !== wake.reason) throw error;
      // The next full wake begins again, or signal rejects.
      return 'refused';
    }
  }, signal);
}
