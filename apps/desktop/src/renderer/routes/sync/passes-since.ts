import type { SettledState } from '../../../contract/connectors.ts';
import type { SyncOutcome } from '../../../contract/desktop.ts';
import type { Feed, FeedChange } from '../../../contract/feed.ts';
import type { Instant } from '../../../contract/instant.ts';
import { settled } from '../../../contract/settled.ts';
import { store } from '../../feed-store.ts';

// What the feed shows of a connector's passes. state: how the newest pass that
// ended went.
type Shown = {
  readonly running: boolean;
  readonly state: SettledState | { readonly kind: 'off' };
};

// The passes that the feed shows from now, when a sync is asked for, until
// signal aborts.
//
// The feed gives a pass no name, so that one began or ended is told by what
// comes of it: a line while it runs, a line when its end changed the state, and
// two bookmarks of the kind pass, one for its start and one for its end, also
// when neither changed a line. The feed can show all of them only after the sync
// has answered.
export class PassesSince {
  readonly #before = store.feed();
  readonly #signal: AbortSignal;
  readonly #onBegun: (connectors: ReadonlySet<string>) => void;
  // The connectors that the feed showed with a pass that runs.
  readonly #seenRunning = new Set<string>();
  readonly #bookmarks = new Map<string, number>();
  #begun: ReadonlySet<string> = new Set();

  // onBegun is told of every connector whose pass started or ended since, each
  // time that there is one more.
  constructor(
    signal: AbortSignal,
    onBegun: (connectors: ReadonlySet<string>) => void,
  ) {
    this.#signal = signal;
    this.#onBegun = onBegun;
    this.#look();
    signal.addEventListener(
      'abort',
      store.subscribe((change) => {
        this.#count(change);
        this.#look();
      }),
      { once: true },
    );
  }

  // Resolves once the feed shows a newer pass than the one that ended so, or
  // that the connector was turned off or on again since.
  //
  // Known limit: after an outcome with no endedAt, a newer pass that does not
  // load is known only while it runs. After one that loaded with an unknown end,
  // so is a newer pass that loads.
  async newerThan(outcome: SyncOutcome): Promise<void> {
    const { connector } = outcome;
    const newerEnded = (feed: Feed) => {
      const now = shown(feed, connector);
      return now !== undefined && this.#isNewer(now, outcome);
    };
    if (this.#hasEndToShow(outcome))
      await store.until(
        (feed) => newerEnded(feed) || this.#showsEnd(feed, outcome),
        this.#signal,
      );
    const wasOff = shown(store.feed(), connector)?.state.kind === 'off';
    await store.until((feed) => {
      const now = shown(feed, connector);
      return (
        newerEnded(feed) ||
        now?.running === true ||
        (wasOff && now !== undefined && now.state.kind !== 'off')
      );
    }, this.#signal);
  }

  // Whether something later than this outcome left the connector so.
  #isNewer({ state }: Shown, outcome: SyncOutcome): boolean {
    if (state.kind === 'off')
      return !(outcome.kind === 'stopped' && outcome.why === 'removed');
    const endedAt = 'endedAt' in outcome ? outcome.endedAt : undefined;
    if (endedAt === undefined) {
      // A load since can be its own.
      if (outcome.kind === 'loaded' || outcome.kind === 'partial') return false;
      // This sync loaded nothing, so any load since is of another.
      const before = shown(this.#before, outcome.connector);
      return (
        before !== undefined &&
        lastSuccessAt(state) !== lastSuccessAt(before.state)
      );
    }
    const at = cameAt(state);
    return at !== null && isAfter(at, endedAt);
  }

  // Whether the feed shows an end of this sync, now or later. Asked when the
  // sync answers: one that names no end and of which the feed showed no pass by
  // then has none, so the next pass is a newer one. Known limit: a pass of its
  // own that the feed shows only after the answer is taken for a newer one.
  #hasEndToShow(outcome: SyncOutcome): boolean {
    if (this.#begun.has(outcome.connector)) return true;
    switch (outcome.kind) {
      case 'loaded':
      case 'partial':
        return true;
      case 'failed':
        return outcome.endedAt !== undefined || outcome.end !== undefined;
      // One that was removed shows as off.
      case 'stopped':
        return outcome.why !== 'interrupted';
    }
  }

  // Whether the feed shows how this sync ended.
  #showsEnd(feed: Feed, outcome: SyncOutcome): boolean {
    const endedAt = 'endedAt' in outcome ? outcome.endedAt : undefined;
    // The status does not show a pass that was stopped, as by another run.
    if (endedAt === undefined || outcome.kind === 'stopped')
      return this.#ended(feed, outcome.connector);
    const now = shown(feed, outcome.connector);
    const at = now === undefined ? null : cameAt(now.state);
    return at !== null && !isAfter(endedAt, at);
  }

  #count(change: FeedChange): void {
    if (change.kind !== 'line' || change.line.type !== 'bookmark') return;
    const { read } = change.line;
    if (read.kind === 'pass')
      this.#bookmarks.set(read.connector, this.#counted(read.connector) + 1);
  }

  #counted(connector: string): number {
    return this.#bookmarks.get(connector) ?? 0;
  }

  #look(): void {
    const feed = store.feed();
    if (feed.kind === 'ended' || feed.imports.kind !== 'reachable') return;
    const begun = new Set(this.#begun);
    for (const connector of feed.imports.connectors.keys()) {
      if (shown(feed, connector)?.running === true)
        this.#seenRunning.add(connector);
      if (
        this.#seenRunning.has(connector) ||
        this.#counted(connector) > 0 ||
        this.#changed(feed, connector)
      )
        begun.add(connector);
    }
    if (begun.size === this.#begun.size) return;
    this.#begun = begun;
    this.#onBegun(begun);
  }

  // Whether a pass of it ended since.
  #ended(feed: Feed, connector: string): boolean {
    return (
      shown(feed, connector)?.running === false &&
      (this.#seenRunning.has(connector) ||
        this.#counted(connector) > 1 ||
        this.#changed(feed, connector))
    );
  }

  #changed(feed: Feed, connector: string): boolean {
    const before = shown(this.#before, connector);
    const now = shown(feed, connector);
    return (
      before !== undefined &&
      now !== undefined &&
      endedText(now) !== endedText(before)
    );
  }
}

function isAfter(later: Instant, earlier: Instant): boolean {
  return Date.parse(later) > Date.parse(earlier);
}

// undefined while the feed cannot tell.
function shown(feed: Feed, name: string): Shown | undefined {
  if (feed.kind === 'ended' || feed.imports.kind !== 'reachable')
    return undefined;
  const connector = feed.imports.connectors.get(name);
  if (connector === undefined) return undefined;
  if (connector.kind === 'off')
    return { running: false, state: { kind: 'off' } };
  return {
    running: connector.state.kind === 'syncing',
    state: settled(connector.state),
  };
}

// When the pass that left the connector so ended, or when it failed with no
// pass. Null when it is off or no pass ended yet.
function cameAt(state: Shown['state']): Instant | null {
  switch (state.kind) {
    case 'off':
    case 'waiting':
      return null;
    case 'synced':
      return state.loaded.lastSuccessAt;
    case 'partial':
      return state.endedAt;
    case 'failed':
      return state.endedAt ?? state.failingSince;
  }
}

function lastSuccessAt(state: Shown['state']): Instant | null {
  return 'loaded' in state ? (state.loaded?.lastSuccessAt ?? null) : null;
}

// The same text as long as the newest pass that ended is the same. Without the
// currency, which changes also when no pass runs.
function endedText({ state }: Shown): string {
  return JSON.stringify({ ...state, loaded: lastSuccessAt(state) });
}
