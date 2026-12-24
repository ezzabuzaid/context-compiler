import type { Instant } from './instant.ts';

type Identity = {
  readonly connector: string;
  readonly title: string;
  readonly group: 'apple' | 'macos' | 'apps' | 'web' | 'own';
  // What the connector declares that it leaves out; empty: it declares nothing.
  readonly excludes: readonly string[];
};

// How current the store that the connector reads is.
export type Currency =
  | { readonly kind: 'live' }
  // Its app saves only at times; at: the last save.
  | { readonly kind: 'as-of'; readonly at: Instant }
  // The one app that writes it does not run; at: when that app last wrote.
  | {
      readonly kind: 'closed';
      readonly at: Instant;
      readonly app: string;
      // The bundle identifier, by which main opens the app.
      readonly bundle: string;
    };

export type Loaded = {
  readonly lastSuccessAt: Instant;
  readonly currency: Currency;
};

export type Permission =
  'full-disk-access' | 'contacts' | 'calendars' | 'reminders';

export type StreamFailure = { readonly stream: string; readonly error: string };

export type FailureCause =
  | { readonly kind: 'no-access'; readonly permission: Permission }
  // The store that it reads is not on this Mac.
  | { readonly kind: 'no-data' }
  | {
      readonly kind: 'site-unreachable';
      readonly site: string;
      readonly error: string;
    }
  | { readonly kind: 'every-stream'; readonly error: string }
  // It could not start, so no pass ran.
  | { readonly kind: 'not-connected'; readonly error: string };

type PartialCause =
  | {
      readonly kind: 'streams';
      readonly of: number;
      readonly failed: readonly [StreamFailure, ...StreamFailure[]];
    }
  // The pass of one of its connections failed with no stream to name.
  | { readonly kind: 'connection'; readonly error: string };

// How the newest pass that ended went. waiting: none has ended yet. loaded
// null: nothing loaded yet.
export type SettledState =
  | { readonly kind: 'waiting' }
  | { readonly kind: 'synced'; readonly loaded: Loaded }
  | {
      readonly kind: 'partial';
      readonly loaded: Loaded | null;
      readonly failingSince: Instant;
      readonly cause: PartialCause;
    }
  | {
      readonly kind: 'failed';
      readonly loaded: Loaded | null;
      readonly failingSince: Instant;
      readonly cause: FailureCause;
    };

export type Progress =
  // The process that runs the pass does not say.
  | { readonly kind: 'unreported' }
  | {
      readonly kind: 'phases';
      readonly done: readonly string[];
      readonly now: string;
      readonly later: readonly string[];
    };

export type SyncState =
  | SettledState
  // before stays, so a retry of a broken connector does not hide its failure.
  | {
      readonly kind: 'syncing';
      readonly before: SettledState;
      readonly progress: Progress;
    };

export type Connector = Identity &
  (
    | { readonly kind: 'on'; readonly state: SyncState }
    // kept: whether the warehouse still holds its rows.
    | {
        readonly kind: 'off';
        readonly kept: { readonly kind: 'nothing' } | { readonly kind: 'data' };
      }
  );

// A connector as the settings alone know it, with nothing of its passes.
export type KnownConnector = Identity & { readonly kind: 'on' | 'off' };
