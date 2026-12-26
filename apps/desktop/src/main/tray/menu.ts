import type { MenuItemConstructorOptions } from 'electron';

import type { Place } from '../../contract/desktop.ts';
import type { Feed } from '../../contract/feed.ts';
import { googleStates } from '../../contract/google-words.ts';
import { moment } from '../../contract/moment.ts';
import { type Need, needs } from '../../contract/needs.ts';
import { permissionNames } from '../../contract/permission-names.ts';
import { summary } from './summary.ts';

// What the items of the menu do.
export type MenuActions = {
  readonly openWindow: () => void;
  readonly open: (place: Place) => void;
  readonly syncNow: () => void;
  readonly startBackgroundSync: () => void;
  readonly stopBackgroundSync: () => void;
};

export function menu(
  feed: Feed,
  actions: MenuActions,
): MenuItemConstructorOptions[] {
  const waiting = feed.kind === 'open' ? needs(feed) : [];
  return [
    { label: summary(feed).text, enabled: false },
    ...waiting.map((need) => {
      const { place, ...words } = item(need);
      return {
        ...words,
        click: () => {
          actions.open(place);
        },
      };
    }),
    { type: 'separator' },
    {
      label: 'Sync Now',
      enabled: feed.kind === 'open' && feed.imports.kind === 'reachable',
      click: actions.syncNow,
    },
    backgroundSync(feed, actions),
    { type: 'separator' },
    waiting.length > 0
      ? {
          label: 'Open Overview…',
          accelerator: 'Command+O',
          click: () => {
            actions.open({ kind: 'overview' });
          },
        }
      : {
          label: 'Open Context Compiler…',
          accelerator: 'Command+O',
          click: actions.openWindow,
        },
    { label: 'Quit', role: 'quit' },
  ];
}

function backgroundSync(
  feed: Feed,
  actions: MenuActions,
): MenuItemConstructorOptions {
  const known = feed.kind === 'open' && feed.backgroundSync.kind !== 'reading';
  const checked = known && feed.backgroundSync.kind !== 'off';
  return {
    label: 'Background Sync',
    type: 'checkbox',
    checked,
    enabled: known,
    click: (item) => {
      // Electron flips the mark at the click, but only the feed knows whether
      // the job runs.
      item.checked = checked;
      if (checked) actions.stopBackgroundSync();
      else actions.startBackgroundSync();
    },
  };
}

function item(need: Need): {
  readonly label: string;
  readonly sublabel: string;
  readonly place: Place;
} {
  switch (need.kind) {
    case 'permission':
      return {
        label: permissionNames[need.permission.permission],
        sublabel: 'Off',
        place: { kind: 'setup' },
      };
    case 'voice-notes':
      return {
        label: 'Voice notes',
        sublabel: 'Speech model missing',
        place: { kind: 'setup' },
      };
    case 'google':
      return {
        label: 'Google account',
        sublabel: googleStates[need.google.kind],
        place: { kind: 'setup' },
      };
    case 'instagram':
      return {
        label: 'Instagram sign-in',
        sublabel: 'Signed out',
        place: { kind: 'setup' },
      };
    case 'failed':
    case 'partial':
      return {
        label: need.connector.title,
        sublabel: `Failing since ${moment(need.state.failingSince)}`,
        place: { kind: 'connector', connector: need.connector.connector },
      };
  }
}
