import type { Connector, SyncState } from '../src/contract/connectors.ts';
import type {
  ChoiceList,
  Narrowable,
  Narrowing,
} from '../src/contract/narrowing.ts';

// The time at which the states' instants make sense. A test sets the page's
// clock to it.
export const now = '2026-12-22T12:00:00.000Z';
export const lastSync = '2026-12-22T10:00:00.000Z';
export const dayBefore = '2026-12-21T10:00:00.000Z';

const notNarrowable: Narrowable = {
  lists: [],
  datedBy: null,
  storesFiles: false,
};

const byProfile: Narrowable = {
  lists: [collections('profiles')],
  datedBy: 'visit time',
  storesFiles: false,
};

// Every connector that the CLI ships, in the order it lists them.
const shipped = {
  accounts: {
    title: 'Accounts',
    group: 'macos',
    excludes: [],
    narrowable: notNarrowable,
  },
  activity: {
    title: 'Activity',
    group: 'macos',
    excludes: [],
    narrowable: notNarrowable,
  },
  arc: { title: 'Arc', group: 'apps', excludes: [], narrowable: byProfile },
  books: {
    title: 'Books',
    group: 'apple',
    excludes: [],
    narrowable: { ...notNarrowable, storesFiles: true },
  },
  calendar: {
    title: 'Calendar',
    group: 'apple',
    excludes: ['Microsoft 365 group calendars that Calendar does not sync'],
    narrowable: {
      lists: [accounts('accounts'), collections('calendars')],
      datedBy:
        'event dates (events that overlap the range; with none, every event from 2000 until a year after each import)',
      storesFiles: true,
    },
  },
  'call-history': {
    title: 'Call History',
    group: 'apple',
    excludes: [],
    narrowable: { ...notNarrowable, datedBy: 'call date' },
  },
  chrome: {
    title: 'Google Chrome',
    group: 'apps',
    excludes: [],
    narrowable: byProfile,
  },
  clock: {
    title: 'Clock',
    group: 'apple',
    excludes: [],
    narrowable: notNarrowable,
  },
  contacts: {
    title: 'Contacts',
    group: 'apple',
    excludes: [],
    narrowable: {
      lists: [collections('accounts')],
      datedBy: null,
      storesFiles: true,
    },
  },
  dia: { title: 'Dia', group: 'apps', excludes: [], narrowable: byProfile },
  edge: {
    title: 'Microsoft Edge',
    group: 'apps',
    excludes: [],
    narrowable: byProfile,
  },
  instagram: {
    title: 'Instagram',
    group: 'web',
    excludes: [],
    narrowable: {
      lists: [collections('profiles')],
      datedBy: 'date posted',
      storesFiles: true,
    },
  },
  mail: {
    title: 'Mail',
    group: 'apple',
    excludes: [],
    narrowable: {
      lists: [accounts('accounts'), collections('mailboxes')],
      datedBy: 'date received (date sent if missing)',
      storesFiles: true,
    },
  },
  messages: {
    title: 'Messages',
    group: 'apple',
    excludes: [],
    narrowable: {
      lists: [collections('chats')],
      datedBy: 'message date',
      storesFiles: true,
    },
  },
  notes: {
    title: 'Notes',
    group: 'apple',
    excludes: [],
    narrowable: {
      lists: [accounts('accounts'), collections('folders')],
      datedBy: 'date last edited',
      storesFiles: true,
    },
  },
  'notification-center': {
    title: 'Notification Center',
    group: 'macos',
    excludes: ['Notifications older than macOS keeps'],
    narrowable: { ...notNarrowable, datedBy: 'delivery date' },
  },
  opensooq: {
    title: 'OpenSooq',
    group: 'web',
    excludes: [],
    narrowable: {
      lists: [{ scope: 'collectionIds', title: 'categories', none: 'nothing' }],
      datedBy: null,
      storesFiles: false,
    },
  },
  reminders: {
    title: 'Reminders',
    group: 'apple',
    excludes: [],
    narrowable: {
      lists: [accounts('accounts'), collections('lists')],
      datedBy: null,
      storesFiles: false,
    },
  },
  safari: {
    title: 'Safari',
    group: 'apple',
    excludes: [],
    narrowable: { ...byProfile, storesFiles: true },
  },
  slack: {
    title: 'Slack',
    group: 'apps',
    excludes: ['Messages the Slack app has not loaded', 'Slack Lists'],
    narrowable: {
      lists: [accounts('workspaces'), collections('conversations')],
      datedBy: 'date sent',
      storesFiles: true,
    },
  },
  teams: {
    title: 'Microsoft Teams',
    group: 'apps',
    excludes: ['Messages the Teams app has not loaded'],
    narrowable: {
      lists: [accounts('accounts'), collections('conversations')],
      datedBy: 'date sent',
      storesFiles: false,
    },
  },
  wallet: {
    title: 'Wallet',
    group: 'apple',
    excludes: [],
    narrowable: { ...notNarrowable, storesFiles: true },
  },
  whatsapp: {
    title: 'WhatsApp',
    group: 'apps',
    excludes: ['Photos and videos this Mac never downloaded'],
    narrowable: {
      lists: [collections('chats')],
      datedBy: 'date sent',
      storesFiles: true,
    },
  },
} as const satisfies Record<
  string,
  Pick<Connector, 'title' | 'group' | 'excludes' | 'narrowable'>
>;

function accounts(title: string): Narrowable['lists'][number] {
  return { scope: 'accountIds', title, none: 'everything' };
}

function collections(title: string): Narrowable['lists'][number] {
  return { scope: 'collectionIds', title, none: 'everything' };
}

type Name = keyof typeof shipped;

export const names = Object.keys(shipped).filter(isName);

// What options prints of a connector in a state that is not about its choices.
export function choices(connector: string): readonly ChoiceList[] | undefined {
  if (!isName(connector)) return undefined;
  return shipped[connector].narrowable.lists.map(({ scope }) => ({
    scope,
    options: [
      { id: 'personal', label: 'Personal' },
      { id: 'work', label: 'Work' },
    ],
  }));
}

function isName(name: string): name is Name {
  return name in shipped;
}

export const notNarrowed: Narrowing = {
  accountIds: null,
  collectionIds: null,
  since: null,
  until: null,
  attachments: true,
};

export function on(connector: Name, state: SyncState): Connector {
  return {
    connector,
    ...shipped[connector],
    narrowing: notNarrowed,
    kind: 'on',
    state,
  };
}

// One that keeps data was set up before.
export function off(
  connector: Name,
  kept: Extract<Connector, { kind: 'off' }>['kept'],
): Connector {
  return {
    connector,
    ...shipped[connector],
    narrowing: kept.kind === 'data' ? notNarrowed : null,
    kind: 'off',
    kept,
  };
}

// The usual connectors: the 21 that read this Mac are on and loaded, and the
// two of the web are off.
const usual = names.map((name) =>
  shipped[name].group === 'web'
    ? off(name, { kind: 'nothing' })
    : on(name, {
        kind: 'synced',
        loaded: { lastSuccessAt: lastSync, currency: { kind: 'live' } },
      }),
);

// The usual connectors, with changed in the place of those that it names.
export function connectors(
  ...changed: readonly Connector[]
): readonly Connector[] {
  return usual.map(
    (connector) =>
      changed.find((other) => other.connector === connector.connector) ??
      connector,
  );
}
