import type { SettledState, SyncState } from './connectors.ts';

// How the newest pass that ended went, also while the next one runs.
export function settled(state: SyncState): SettledState {
  return state.kind === 'syncing' ? state.before : state;
}
