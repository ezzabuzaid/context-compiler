import type {
  ConnectorGroup,
  Permission,
} from '@workspace/connector/connector';

import type { Narrowable, Narrowing } from './narrowing.ts';

// What a connector is, on or off.
export type Configured = {
  readonly connector: string;
  readonly title: string;
  readonly group: ConnectorGroup;
  // What the connector declares that it leaves out; empty: it declares nothing.
  readonly excludes: readonly string[];
  readonly narrowable: Narrowable;
  // null: never set up.
  readonly narrowing: Narrowing | null;
};

// How current the store that the connector reads is.
export type Currency =
  | { readonly kind: 'live' }
  // at: when what the connector loaded last matched the store, no later than
  // when the app last wrote a store that it writes only at times.
  | { readonly kind: 'as-of'; readonly at: string }
  // The one app that writes the store does not run; at: when what the connector
  // loaded from it last matched the store, the oldest of its streams.
  | {
      readonly kind: 'closed';
      readonly at: string;
      readonly app: string;
      readonly bundle: string;
    };

export type Loaded = {
  readonly lastSuccessAt: string;
  readonly currency: Currency;
};

// A stream that did not load completely. partial: a part of it did.
export type StreamFailure = {
  readonly stream: string;
  readonly state: 'failed' | 'partial';
  readonly error: string;
};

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
  // Its newest pass failed, and none of the streams that it copies now did, as
  // when an update replaced them.
  | { readonly kind: 'connection'; readonly error: string }
  // It could not start, so no pass ran.
  | { readonly kind: 'not-connected'; readonly error: string };

export type PartialCause =
  | {
      readonly kind: 'streams';
      readonly of: number;
      readonly failed: readonly [StreamFailure, ...StreamFailure[]];
    }
  // The pass of one of its connections failed with no stream to name.
  | { readonly kind: 'connection'; readonly error: string }
  // All that did not load is in the user's Google account, and the CLI has no
  // Google sign-in that works. error: why, and what to do.
  | { readonly kind: 'no-google-sign-in'; readonly error: string };

// How the newest pass ended that was not stopped: a stop, such as a restart, a
// sleep or Ctrl-C, says nothing about a connector. waiting: none has ended yet,
// or none since what it loaded was cleared, as when a new selection replaced it.
// loaded null: no pass loaded everything yet. endedAt: when that pass ended, as
// the outcome of its sync says it; of several connections, when the last did.
export type SettledState =
  | {
      readonly kind: 'waiting';
      // first-sync: nothing ever loaded, or the user deleted what did.
      readonly for: 'first-sync' | 'new-selection';
    }
  | { readonly kind: 'synced'; readonly loaded: Loaded }
  | {
      readonly kind: 'partial';
      readonly loaded: Loaded | null;
      readonly failingSince: string;
      readonly endedAt: string;
      readonly cause: PartialCause;
    }
  | {
      readonly kind: 'failed';
      readonly loaded: Loaded | null;
      readonly failingSince: string;
      readonly endedAt: string;
      readonly cause: Exclude<FailureCause, { kind: 'not-connected' }>;
    }
  // It failed with no pass, so no pass ended.
  | {
      readonly kind: 'failed';
      readonly loaded: Loaded | null;
      readonly failingSince: string;
      readonly endedAt?: undefined;
      readonly cause: Exclude<
        FailureCause,
        { kind: 'every-stream' | 'connection' }
      >;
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

type SyncState =
  | SettledState
  // before stays, so a retry of a broken connector does not hide its failure.
  | {
      readonly kind: 'syncing';
      readonly before: SettledState;
      readonly progress: Progress;
    };

export type ConnectorStatus = Configured &
  (
    | { readonly kind: 'on'; readonly state: SyncState }
    // kept: whether the warehouse still holds rows of its streams.
    | {
        readonly kind: 'off';
        readonly kept: { readonly kind: 'nothing' } | { readonly kind: 'data' };
      }
  );

// A connector as the settings alone know it, with nothing of its passes.
export type KnownConnector = Configured & { readonly kind: 'on' | 'off' };

export type Status =
  | {
      readonly warehouse: 'reachable';
      readonly connectors: readonly ConnectorStatus[];
    }
  // The history of the passes is in the warehouse, so nothing is claimed of it.
  | {
      readonly warehouse: 'unreachable';
      readonly error: string;
      readonly connectors: readonly KnownConnector[];
    };
