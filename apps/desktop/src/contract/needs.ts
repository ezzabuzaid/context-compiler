import type {
  Connector,
  PartialCause,
  SettledState,
  SyncState,
} from './connectors.ts';
import type { OpenFeed } from './feed.ts';
import { settled } from './settled.ts';
import type {
  GoogleAccount,
  InstagramSignIn,
  PermissionStatus,
} from './setup.ts';

type OnConnector = Extract<Connector, { kind: 'on' }>;

// A connector that lacks only the Google sign-in is no need of its own. While
// nobody is signed in, the need of the Google account speaks for it, and after
// that it waits for its next pass, which asks the user for nothing.
type PartlyFailed = Omit<
  Extract<SettledState, { kind: 'partial' }>,
  'cause'
> & {
  readonly cause: Exclude<PartialCause, { kind: 'no-google-sign-in' }>;
};

// stopped: how many connectors that are on need it, at least one.
type PermissionNeed = {
  readonly kind: 'permission';
  readonly permission: PermissionStatus;
  readonly stopped: number;
};

export type Need =
  | PermissionNeed
  // No connector can sync, and nothing is known of the passes.
  | { readonly kind: 'warehouse' }
  // The chosen speech model is gone, and a connector that is on has voice notes.
  | { readonly kind: 'voice-notes' }
  // waiting: the connectors whose newest pass lacked the sign-in.
  | {
      readonly kind: 'google';
      readonly google: Extract<
        GoogleAccount,
        { kind: 'no-client' | 'signed-out' | 'expired' }
      >;
      readonly waiting: readonly OnConnector[];
    }
  | {
      readonly kind: 'instagram';
      readonly instagram: Extract<InstagramSignIn, { kind: 'signed-out' }>;
    }
  // state: how its newest pass that ended went, also while the next one runs.
  | {
      readonly kind: 'failed';
      readonly connector: OnConnector;
      readonly state: Extract<SettledState, { kind: 'failed' }>;
    }
  | {
      readonly kind: 'partial';
      readonly connector: OnConnector;
      readonly state: PartlyFailed;
    };

// As the user is told of it: the missing permissions together are one thing.
export type NeedRow =
  | Exclude<Need, PermissionNeed>
  | {
      readonly kind: 'permissions';
      readonly missing: readonly [PermissionNeed, ...PermissionNeed[]];
    };

// The needs as Overview lists them. Overview, the sidebar, Setup and the tray
// all count with it, so they cannot disagree.
export function needRows(feed: OpenFeed): readonly NeedRow[] {
  const all = needs(feed);
  const others = all.filter((need) => need.kind !== 'permission');
  const [first, ...rest] = all.filter((need) => need.kind === 'permission');
  if (first === undefined) return others;
  return [{ kind: 'permissions', missing: [first, ...rest] }, ...others];
}

// What waits for the user, in the order it is listed. Each missing permission
// is by itself, because each has its own switch and its own notification.
export function needs(feed: OpenFeed): readonly Need[] {
  const { imports, voiceNotes, google, instagram } = feed;
  const missing = missingPermissions(feed);
  const found: Need[] = [...missing];
  if (imports.kind === 'unreachable') found.push({ kind: 'warehouse' });
  if (
    voiceNotes.kind === 'chosen-missing' &&
    imports.kind !== 'reading' &&
    voiceNotes.connectors.some(
      (name) => imports.connectors.get(name)?.kind === 'on',
    )
  )
    found.push({ kind: 'voice-notes' });
  if (
    google.kind === 'no-client' ||
    google.kind === 'signed-out' ||
    google.kind === 'expired'
  )
    found.push({ kind: 'google', google, waiting: lackingGoogle(imports) });
  if (instagram.kind === 'signed-out')
    found.push({ kind: 'instagram', instagram });
  if (imports.kind !== 'reachable') return found;
  const partial: Need[] = [];
  for (const connector of imports.connectors.values()) {
    if (connector.kind === 'off') continue;
    const state = settled(connector.state);
    if (state.kind === 'partial') {
      const { cause } = state;
      if (cause.kind !== 'no-google-sign-in')
        partial.push({
          kind: 'partial',
          connector,
          state: { ...state, cause },
        });
    }
    if (state.kind !== 'failed') continue;
    const { cause } = state;
    // One missing permission is one need, not one for each connector it fails.
    const listed =
      cause.kind === 'no-access' &&
      missing.some(
        ({ permission }) => permission.permission === cause.permission,
      );
    if (!listed) found.push({ kind: 'failed', connector, state });
  }
  return [...found, ...partial];
}

// Nothing waits for the user, nothing that could is still unknown, and no
// connector that is on waits for a pass to load what it has not loaded yet.
export function allGood(feed: OpenFeed): boolean {
  const { imports, backgroundSync } = feed;
  // Only the warehouse knows how the passes went.
  if (imports.kind !== 'reachable') return false;
  const on = imports.connectors
    .values()
    .filter((connector) => connector.kind === 'on')
    .toArray();
  return (
    on.length > 0 &&
    on.every(
      ({ state }) => settled(state).kind !== 'waiting' && !lackedGoogle(state),
    ) &&
    backgroundSync.kind === 'running' &&
    setupKnown(feed) &&
    needs(feed).length === 0
  );
}

// Whether every part that can ask the user for something in Setup was read. A
// permission and the speech model count only for a connector that is on, so the
// connectors are one.
export function setupKnown({
  imports,
  permissions,
  voiceNotes,
  google,
  instagram,
}: OpenFeed): boolean {
  return [imports, permissions, voiceNotes, google, instagram].every(
    ({ kind }) => kind !== 'reading',
  );
}

function lackingGoogle(imports: OpenFeed['imports']): readonly OnConnector[] {
  if (imports.kind !== 'reachable') return [];
  return imports.connectors
    .values()
    .filter((connector) => connector.kind === 'on')
    .filter(({ state }) => lackedGoogle(state))
    .toArray();
}

// Whether its newest pass that ended lacked the sign-in, and nothing else.
function lackedGoogle(state: SyncState): boolean {
  const newest = settled(state);
  return newest.kind === 'partial' && newest.cause.kind === 'no-google-sign-in';
}

// Those that a connector that is on needs. Setup lists the others too.
function missingPermissions({
  imports,
  permissions,
}: OpenFeed): readonly PermissionNeed[] {
  if (permissions.kind === 'reading' || imports.kind === 'reading') return [];
  return permissions.all
    .filter(({ granted }) => !granted)
    .map((permission) => ({
      kind: 'permission' as const,
      permission,
      stopped: permission.connectors.filter(
        (name) => imports.connectors.get(name)?.kind === 'on',
      ).length,
    }))
    .filter(({ stopped }) => stopped > 0);
}
