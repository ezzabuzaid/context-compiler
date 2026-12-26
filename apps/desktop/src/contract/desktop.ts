import type { NotifyLimit } from './alerts.ts';
import type { Permission } from './connectors.ts';
import type { FeedChange } from './feed.ts';
import type { Instant } from './instant.ts';
import type { ChoiceList, Narrowing } from './narrowing.ts';

// A refusal is a value, because Electron passes no error object from main to
// the page, only its message. T is null for a command that gives nothing back.
export type Answer<T = null> =
  | { readonly kind: 'done'; readonly value: T }
  | { readonly kind: 'refused'; readonly message: string };

// endedAt: when its pass ended, which the feed then shows too: as lastSuccessAt
// of one that loaded, as endedAt of one that did not. unknown: it ended, but the
// CLI could not read when.
type EndTime =
  | { readonly endedAt: Instant; readonly end?: undefined }
  | { readonly end: 'unknown'; readonly endedAt?: undefined };

export type SyncOutcome = { readonly connector: string } & (
  | ({ readonly kind: 'loaded'; readonly rows: number } & EndTime)
  | ({
      readonly kind: 'partial';
      readonly rows: number;
      readonly error: string;
    } & EndTime)
  | ({
      readonly kind: 'failed';
      readonly error: string;
      // Whether the import before failed with the same error.
      readonly sameAsBefore: boolean;
    } & (
      | EndTime
      // The sync history recorded no failed pass of it.
      | { readonly endedAt?: undefined; readonly end?: undefined }
    ))
  // removed: it was turned off meanwhile. interrupted: the process that ran
  // the pass stopped first.
  | { readonly kind: 'stopped'; readonly why: 'removed' | 'interrupted' }
  // Another sync, as one of another store, took the connector over.
  | ({
      readonly kind: 'stopped';
      readonly why: 'superseded';
      readonly error: string;
    } & EndTime)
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

  // One list for each that narrowable names. It opens the connector's app data,
  // so it is refused without the permission for it.
  readonly choices: (
    connector: string,
  ) => Promise<Answer<readonly ChoiceList[]>>;
  // Saves the narrowing in place of the one before, which replaces the import,
  // and turns the connector on. done: it is saved; its sync starts then, and the
  // feed tells how it goes.
  readonly narrow: (connector: string, narrowing: Narrowing) => Promise<Answer>;
  // How many rows deleteData would delete.
  readonly countRows: (connector: string) => Promise<Answer<number>>;
  readonly deleteData: (connector: string) => Promise<Answer>;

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
