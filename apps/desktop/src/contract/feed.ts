import type { Alerts } from './alerts.ts';
import type { BackgroundSync } from './background-sync.ts';
import type { Connector, KnownConnector } from './connectors.ts';
import type {
  GoogleAccount,
  InstagramSignIn,
  PermissionStatus,
  VoiceNotes,
} from './setup.ts';

// What the CLI has read again: what it was told has changed, or, at its start
// and when it may have missed that, all of it.
export type Reread =
  // The settings of these connectors.
  | { readonly kind: 'settings'; readonly connectors: readonly string[] }
  // A sync of the connector that started or ended, or, progress, went on.
  | { readonly kind: 'pass' | 'progress'; readonly connector: string }
  // What the connector reads from, as after its app was opened or closed. It
  // tells of no sync.
  | { readonly kind: 'upstream'; readonly connector: string }
  // Background sync, after a command changed it, or, run, after a run of it told
  // of itself.
  | { readonly kind: 'background' | 'run' }
  // A part of Setup, or the alerts.
  | { readonly kind: 'setup' | 'alerts' }
  | { readonly kind: 'everything' };

// One line of status --watch --json. Each replaces the whole part it names. A
// bookmark names none: it says that the lines before it have all that the CLI
// read again, and it comes also when nothing changed or a read failed.
export type StatusLine =
  | {
      readonly type: 'snapshot';
      readonly warehouse: 'reachable';
      readonly connectors: readonly Connector[];
    }
  | {
      readonly type: 'snapshot';
      readonly warehouse: 'unreachable';
      readonly error: string;
      readonly connectors: readonly KnownConnector[];
    }
  | { readonly type: 'connector'; readonly status: Connector }
  | {
      readonly type: 'warehouse';
      readonly state: 'unreachable';
      readonly error: string;
    }
  | { readonly type: 'background-sync'; readonly job: BackgroundSync }
  | {
      readonly type: 'permissions';
      readonly permissions: readonly PermissionStatus[];
    }
  | { readonly type: 'voice-notes'; readonly voiceNotes: VoiceNotes }
  | { readonly type: 'google'; readonly google: GoogleAccount }
  | { readonly type: 'instagram'; readonly instagram: InstagramSignIn }
  | { readonly type: 'alerts'; readonly alerts: Alerts }
  | { readonly type: 'bookmark'; readonly read: Reread };

// The CLI has not printed this part yet.
type Reading = { readonly kind: 'reading' };

// The connectors by name, in the order the CLI lists them.
export type Imports =
  | {
      readonly kind: 'reachable';
      readonly connectors: ReadonlyMap<string, Connector>;
    }
  // The history of the passes is in the warehouse, so nothing is claimed of it.
  | {
      readonly kind: 'unreachable';
      readonly error: string;
      readonly connectors: ReadonlyMap<string, KnownConnector>;
    };

export type OpenFeed = {
  readonly kind: 'open';
  readonly imports: Reading | Imports;
  readonly backgroundSync: Reading | BackgroundSync;
  readonly permissions:
    | Reading
    | { readonly kind: 'read'; readonly all: readonly PermissionStatus[] };
  readonly voiceNotes: Reading | VoiceNotes;
  readonly google: Reading | GoogleAccount;
  readonly instagram: Reading | InstagramSignIn;
  readonly alerts: Reading | ({ readonly kind: 'read' } & Alerts);
};

// ended: the CLI process that feeds the page ended or printed a bad line.
export type Feed =
  OpenFeed | { readonly kind: 'ended'; readonly message: string };

// What main sends to the page: the whole feed first, then each line.
export type FeedChange =
  | { readonly kind: 'whole'; readonly feed: Feed }
  | { readonly kind: 'line'; readonly line: StatusLine };
