import { useSyncExternalStore } from 'react';

import type {
  Connector,
  KnownConnector,
  SettledState,
} from '../contract/connectors.ts';
import type { Feed, FeedChange, OpenFeed, Reread } from '../contract/feed.ts';
import { afterChange, opened } from '../contract/fold.ts';
import {
  type Need,
  type NeedRow,
  allGood,
  needRows,
  needs,
  setupKnown,
} from '../contract/needs.ts';
import { settled } from '../contract/settled.ts';

// The feed that the main process pushes, held outside React.
class FeedStore {
  #feed: Feed = opened;
  readonly #listeners = new Set<(change: FeedChange) => void>();

  readonly take = (change: FeedChange): void => {
    this.#feed = afterChange(this.#feed, change);
    for (const listener of this.#listeners) listener(change);
  };

  readonly subscribe = (
    listener: (change: FeedChange) => void,
  ): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly feed = (): Feed => this.#feed;

  // Resolves once the feed meets it, which can be at once. It listens until
  // signal aborts, and never resolves after that.
  readonly until = (
    met: (feed: Feed) => boolean,
    signal: AbortSignal,
  ): Promise<void> =>
    new Promise((resolve) => {
      const look = () => {
        if (met(this.#feed)) resolve();
      };
      this.#listen(look, signal);
      look();
    });

  // Calls listener at each bookmark of what is met, and of everything, until
  // signal aborts. An until of a later call looks after it.
  readonly onBookmark = (
    met: (read: Reread) => boolean,
    listener: (read: Reread) => void,
    signal: AbortSignal,
  ): void => {
    this.#listen((change) => {
      if (change.kind !== 'line' || change.line.type !== 'bookmark') return;
      const { read } = change.line;
      if (read.kind === 'everything' || met(read)) listener(read);
    }, signal);
  };

  #listen(listener: (change: FeedChange) => void, signal: AbortSignal): void {
    signal.addEventListener('abort', this.subscribe(listener), { once: true });
  }
}

export const store = new FeedStore();

// What a hook selects must be the same object, or an equal primitive, until it
// changes, or React renders without end. afterChange keeps the objects that a
// line does not name, so a component renders only when its own part changed.
function useSelected<T>(select: (feed: Feed) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(store.feed()));
}

export function useFeed(): Feed {
  return useSelected((feed) => feed);
}

// A part of a feed that ended. Nothing is known of it, and nothing will come.
const ended = { kind: 'ended' } as const;

type Parts = Omit<OpenFeed, 'kind'>;

function usePart<Name extends keyof Parts>(
  name: Name,
): Parts[Name] | typeof ended {
  return useSelected((feed) => (feed.kind === 'open' ? feed[name] : ended));
}

// Changes with every connector. A list takes only the names from it, and each
// row reads its own connector.
export function useImports() {
  return usePart('imports');
}

export function useBackgroundSync() {
  return usePart('backgroundSync');
}

export function usePermissions() {
  return usePart('permissions');
}

export function useVoiceNotes() {
  return usePart('voiceNotes');
}

export function useGoogleAccount() {
  return usePart('google');
}

export function useInstagramSignIn() {
  return usePart('instagram');
}

export function useAlerts() {
  return usePart('alerts');
}

// undefined while the warehouse is away, because only it knows how the passes
// went.
export function useConnector(id: string): Connector | undefined {
  return useSelected((feed) =>
    feed.kind === 'open' && feed.imports.kind === 'reachable'
      ? feed.imports.connectors.get(id)
      : undefined,
  );
}

// What the settings know of a connector, also while the warehouse is away.
export function knownConnector(
  { imports }: OpenFeed,
  id: string,
): KnownConnector | undefined {
  return imports.kind === 'reading' ? undefined : imports.connectors.get(id);
}

export function useKnownConnector(id: string): KnownConnector | undefined {
  return useSelected((feed) =>
    feed.kind === 'open' ? knownConnector(feed, id) : undefined,
  );
}

// undefined for a connector that is off, and while the warehouse is away.
export function useSettledState(id: string): SettledState | undefined {
  const connector = useConnector(id);
  return connector?.kind === 'on' ? settled(connector.state) : undefined;
}

export function useNeeds(): readonly Need[] {
  const feed = useFeed();
  return feed.kind === 'open' ? needs(feed) : [];
}

export function useNeedRows(): readonly NeedRow[] {
  const feed = useFeed();
  return feed.kind === 'open' ? needRows(feed) : [];
}

export function useAllGood(): boolean {
  return useSelected((feed) => feed.kind === 'open' && allGood(feed));
}

export function useFirstRun(): boolean {
  return useSelected(
    (feed) =>
      feed.kind === 'open' &&
      feed.imports.kind !== 'reading' &&
      feed.imports.connectors.values().every(({ kind }) => kind === 'off'),
  );
}

// The needs that Setup has a row for too.
const setupRows: ReadonlySet<NeedRow['kind']> = new Set([
  'permissions',
  'warehouse',
  'voice-notes',
  'google',
  'instagram',
]);

// How many rows of Setup need the user, for the sidebar and for Setup itself.
// undefined when nothing asks yet, but a part that could is not known.
export function useSetupCount(): number | undefined {
  return useSelected((feed) => {
    if (feed.kind === 'ended') return undefined;
    const count = needRows(feed).filter(({ kind }) =>
      setupRows.has(kind),
    ).length;
    return count > 0 || setupKnown(feed) ? count : undefined;
  });
}
