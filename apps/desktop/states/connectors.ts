import type { Connector, SyncState } from '../src/contract/connectors.ts';

// The time at which the states' instants make sense. A test sets the page's
// clock to it.
export const now = '2026-12-22T12:00:00.000Z';
export const lastSync = '2026-12-22T10:00:00.000Z';
export const dayBefore = '2026-12-21T10:00:00.000Z';

// Every connector that the CLI ships, in the order it lists them.
const shipped = {
  accounts: { title: 'Accounts', group: 'macos', excludes: [] },
  activity: { title: 'Activity', group: 'macos', excludes: [] },
  arc: { title: 'Arc', group: 'apps', excludes: [] },
  books: { title: 'Books', group: 'apple', excludes: [] },
  calendar: {
    title: 'Calendar',
    group: 'apple',
    excludes: ['Microsoft 365 group calendars that Calendar does not sync'],
  },
  'call-history': { title: 'Call History', group: 'apple', excludes: [] },
  chrome: { title: 'Google Chrome', group: 'apps', excludes: [] },
  clock: { title: 'Clock', group: 'apple', excludes: [] },
  contacts: { title: 'Contacts', group: 'apple', excludes: [] },
  dia: { title: 'Dia', group: 'apps', excludes: [] },
  edge: { title: 'Microsoft Edge', group: 'apps', excludes: [] },
  instagram: { title: 'Instagram', group: 'web', excludes: [] },
  mail: { title: 'Mail', group: 'apple', excludes: [] },
  messages: { title: 'Messages', group: 'apple', excludes: [] },
  notes: { title: 'Notes', group: 'apple', excludes: [] },
  'notification-center': {
    title: 'Notification Center',
    group: 'macos',
    excludes: ['Notifications older than macOS keeps'],
  },
  opensooq: { title: 'OpenSooq', group: 'web', excludes: [] },
  reminders: { title: 'Reminders', group: 'apple', excludes: [] },
  safari: { title: 'Safari', group: 'apple', excludes: [] },
  slack: {
    title: 'Slack',
    group: 'apps',
    excludes: ['Messages the Slack app has not loaded', 'Slack Lists'],
  },
  teams: {
    title: 'Microsoft Teams',
    group: 'apps',
    excludes: ['Messages the Teams app has not loaded'],
  },
  wallet: { title: 'Wallet', group: 'apple', excludes: [] },
  whatsapp: {
    title: 'WhatsApp',
    group: 'apps',
    excludes: ['Photos and videos this Mac never downloaded'],
  },
} as const satisfies Record<
  string,
  Pick<Connector, 'title' | 'group' | 'excludes'>
>;

type Name = keyof typeof shipped;

export const names = Object.keys(shipped).filter(isName);

function isName(name: string): name is Name {
  return name in shipped;
}

export function on(connector: Name, state: SyncState): Connector {
  return { connector, ...shipped[connector], kind: 'on', state };
}

export function off(
  connector: Name,
  kept: Extract<Connector, { kind: 'off' }>['kept'],
): Connector {
  return { connector, ...shipped[connector], kind: 'off', kept };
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
