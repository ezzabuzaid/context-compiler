import type { Connector, SettledState } from './connectors.ts';
import type { OpenFeed } from './feed.ts';
import { settled } from './settled.ts';
import type {
  GoogleAccount,
  InstagramSignIn,
  PermissionStatus,
} from './setup.ts';

type OnConnector = Extract<Connector, { kind: 'on' }>;

export type Need =
  | { readonly kind: 'permission'; readonly permission: PermissionStatus }
  | {
      readonly kind: 'google';
      readonly google: Extract<
        GoogleAccount,
        { kind: 'no-client' | 'signed-out' | 'expired' }
      >;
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
      readonly state: Extract<SettledState, { kind: 'partial' }>;
    };

// What waits for the user, in the order it is listed. Overview, the sidebar
// and the tray all count with it, so they cannot disagree.
export function needs(feed: OpenFeed): readonly Need[] {
  const { imports, google, instagram } = feed;
  const found: Need[] = [];
  const missing = missingPermissions(feed);
  for (const permission of missing)
    found.push({ kind: 'permission', permission });
  if (
    google.kind === 'no-client' ||
    google.kind === 'signed-out' ||
    google.kind === 'expired'
  )
    found.push({ kind: 'google', google });
  if (instagram.kind === 'signed-out')
    found.push({ kind: 'instagram', instagram });
  if (imports.kind !== 'reachable') return found;
  const partial: Need[] = [];
  for (const connector of imports.connectors.values()) {
    if (connector.kind === 'off') continue;
    const state = settled(connector.state);
    if (state.kind === 'partial')
      partial.push({ kind: 'partial', connector, state });
    if (state.kind !== 'failed') continue;
    const { cause } = state;
    // One missing permission is one need, not one for each connector it fails.
    const listed =
      cause.kind === 'no-access' &&
      missing.some(({ permission }) => permission === cause.permission);
    if (!listed) found.push({ kind: 'failed', connector, state });
  }
  return [...found, ...partial];
}

// Nothing waits for the user, nothing that could is still unknown, and every
// connector that is on has loaded.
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
    on.every(({ state }) => settled(state).kind !== 'waiting') &&
    backgroundSync.kind === 'running' &&
    setupKnown(feed) &&
    needs(feed).length === 0
  );
}

// Whether every part that can ask the user for something in Setup was read. A
// permission counts only for a connector that is on, so the connectors are one.
export function setupKnown({
  imports,
  permissions,
  google,
  instagram,
}: OpenFeed): boolean {
  return [imports, permissions, google, instagram].every(
    ({ kind }) => kind !== 'reading',
  );
}

// Those that a connector that is on needs. Setup lists the others too.
function missingPermissions({
  imports,
  permissions,
}: OpenFeed): readonly PermissionStatus[] {
  if (permissions.kind === 'reading' || imports.kind === 'reading') return [];
  return permissions.all.filter(
    ({ granted, connectors }) =>
      !granted &&
      connectors.some((name) => imports.connectors.get(name)?.kind === 'on'),
  );
}
