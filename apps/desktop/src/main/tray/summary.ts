import type { Feed } from '../../contract/feed.ts';
import { allGood, needRows } from '../../contract/needs.ts';

// The one line that sums the feed up, and how the icon marks it.
export type Summary = {
  readonly text: string;
  readonly tone: 'calm' | 'off' | 'needs' | 'failed';
};

// What stops every sync comes first, then what waits for the user. A connector
// that is tried again still needs the user, so that comes before Syncing.
export function summary(feed: Feed): Summary {
  if (feed.kind === 'ended') return failed('The connectors could not be read');
  const { imports, backgroundSync } = feed;
  if (imports.kind === 'unreachable')
    return failed('Cannot reach the warehouse');
  if (backgroundSync.kind === 'crashing')
    return failed('Background sync is restarting again and again');
  const waiting = needRows(feed);
  const { length } = waiting;
  if (length > 0) {
    if (waiting.every(({ kind }) => kind === 'failed'))
      return failed(
        length === 1 ? '1 connector failed' : `${length} connectors failed`,
      );
    return {
      text: length === 1 ? '1 thing needs you' : `${length} things need you`,
      tone: 'needs',
    };
  }
  if (imports.kind === 'reading') return calm('Loading…');
  const on = imports.connectors
    .values()
    .filter((connector) => connector.kind === 'on')
    .toArray();
  if (on.length === 0) return calm('No connector is on');
  const syncing = on.filter(({ state }) => state.kind === 'syncing');
  const [first] = syncing;
  if (first !== undefined)
    return calm(
      syncing.length === 1
        ? `Syncing ${first.title}`
        : `Syncing ${syncing.length} connectors`,
    );
  if (backgroundSync.kind === 'off')
    return { text: 'Background sync is off', tone: 'off' };
  if (allGood(feed)) return calm('Up to date');
  const waitsFor = on.flatMap(({ state }) =>
    state.kind === 'waiting' ? [state.for] : [],
  );
  if (waitsFor.includes('first-sync')) return calm('Waiting for first sync');
  if (waitsFor.includes('new-selection'))
    return calm('Waiting to import a new selection');
  // One that needed the user is in needs, so this one lacks only what its next
  // sync loads.
  if (on.some(({ state }) => state.kind === 'partial'))
    return calm('Waiting for next sync');
  return calm(
    backgroundSync.kind === 'starting'
      ? 'Background sync is starting'
      : 'Loading…',
  );
}

function calm(text: string): Summary {
  return { text, tone: 'calm' };
}

function failed(text: string): Summary {
  return { text, tone: 'failed' };
}
