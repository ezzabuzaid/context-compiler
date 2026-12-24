import type { Hint } from '@workspace/settings';

import type { Alerts } from './alerts.ts';
import type { BackgroundSync } from './background-sync.ts';
import type { ConnectorStatus, Status } from './connectors.ts';
import type {
  GoogleAccount,
  InstagramSignIn,
  PermissionStatus,
  VoiceNotes,
} from './setup.ts';

// What the feed has read again: what a hint named, or, at its start and when it
// may have missed a hint, all of it.
export type Reread = Hint | { readonly kind: 'everything' };

// One line of status --watch --json. Each replaces the whole part it names, and
// a snapshot, which is also what status --json prints, every connector. A
// bookmark, named after the one of Kubernetes's watch, says that the feed has
// caught up: the lines of what it read are before it, and it comes also when
// that is as it was or could not be read.
//
// The desktop page reads these lines by its own copy of the types of this
// folder, apps/desktop/src/contract, since a package does not import from an
// app. A connector's saved selection, which the page does not read, is only
// here. Change both.
export type StatusLine =
  | ({ readonly type: 'snapshot' } & Status)
  | { readonly type: 'connector'; readonly status: ConnectorStatus }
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
