import type { NotifyLimit } from './alerts.ts';
import type { Permission } from './connectors.ts';
import type { FeedChange } from './feed.ts';

// A refusal is a value, because Electron passes no error object from main to
// the page, only its message. T is null for a command that gives nothing back.
export type Answer<T = null> =
  | { readonly kind: 'done'; readonly value: T }
  | { readonly kind: 'refused'; readonly message: string };

export type SyncOutcome = { readonly connector: string } & (
  | { readonly kind: 'loaded'; readonly rows: number }
  | { readonly kind: 'partial'; readonly rows: number; readonly error: string }
  | {
      readonly kind: 'failed';
      readonly error: string;
      // Whether the sync before failed with the same error.
      readonly sameAsBefore: boolean;
    }
  // removed: it was turned off meanwhile. interrupted: the process that ran
  // the pass stopped first.
  | { readonly kind: 'stopped'; readonly why: 'removed' | 'interrupted' }
);

// A page of the window that the tray or a notification opens.
export type Place =
  | { readonly kind: 'overview' }
  | { readonly kind: 'setup' }
  | { readonly kind: 'connector'; readonly connector: string };

// What the preload exposes and the page calls, as window.desktop. Each function
// is one message; the page never names a channel, a path, a URL or a bundle.
export interface Desktop {
  // The whole feed first, then each change. Returns its unsubscribe.
  readonly onFeed: (listener: (change: FeedChange) => void) => () => void;
  readonly retryFeed: () => Promise<Answer>;
  // Returns its unsubscribe.
  readonly onOpen: (listener: (place: Place) => void) => () => void;

  readonly enable: (connector: string) => Promise<Answer>;
  readonly disable: (connector: string) => Promise<Answer>;
  readonly sync: (connector: string) => Promise<Answer<SyncOutcome>>;
  readonly syncAll: () => Promise<Answer<readonly SyncOutcome[]>>;

  readonly startBackgroundSync: () => Promise<Answer>;
  readonly stopBackgroundSync: () => Promise<Answer>;
  readonly restartBackgroundSync: () => Promise<Answer>;
  readonly openBackgroundLog: () => Promise<Answer>;

  readonly openApp: (connector: string) => Promise<Answer>;
  readonly openPermissionSettings: (permission: Permission) => Promise<Answer>;
  readonly openSite: (site: 'google-cloud' | 'instagram') => Promise<Answer>;

  // A model by its id; null turns voice notes off.
  readonly chooseSpeechModel: (model: string | null) => Promise<Answer>;
  // Asks for the client file, then signs in with it.
  readonly chooseGoogleClient: () => Promise<Answer<'signed-in' | 'cancelled'>>;
  readonly signInToGoogle: () => Promise<Answer>;
  readonly notifyAfter: (limit: NotifyLimit) => Promise<Answer>;
}
