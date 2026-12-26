import {
  type ConnectorStatus,
  type Status,
  streamFailures,
} from '@workspace/imports';

import { Table } from './table.ts';

const relativeTime = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

type Listed = Status['connectors'][number];
type On = Extract<ConnectorStatus, { kind: 'on' }>;
type Settled = Exclude<On['state'], { kind: 'syncing' }>;
type Failing = Extract<Settled, { kind: 'partial' | 'failed' }>;

function ago(instant: string): string {
  const seconds = Math.round((Date.parse(instant) - Date.now()) / 1000);
  for (const [unit, size] of [
    ['day', 86_400],
    ['hour', 3_600],
    ['minute', 60],
  ] as const)
    if (Math.abs(seconds) >= size)
      return relativeTime.format(Math.trunc(seconds / size), unit);
  return 'just now';
}

const headers = [
  'Connector',
  'Configuration',
  'Sync',
  'Last success',
  'Current as of',
  'Scope',
];

// How the newest pass of a connector ended, also while the next one runs.
function settled(state: On['state']): Settled {
  return state.kind === 'syncing' ? state.before : state;
}

// A connector that is off, or whose passes are not known, has no state.
function syncCells(connector: Listed): readonly string[] {
  if (!('state' in connector)) return ['—', '—', '—'];
  const newest = settled(connector.state);
  const loaded = newest.kind === 'waiting' ? null : newest.loaded;
  if (loaded === null) return [connector.state.kind, 'never', 'never'];
  const { lastSuccessAt, currency } = loaded;
  return [
    connector.state.kind,
    ago(lastSuccessAt),
    currency.kind === 'live' ? 'now' : ago(currency.at),
  ];
}

// The narrowing in few words: "accounts: 2, since 2026-01-01".
function scope({ narrowable, narrowing }: Listed): string | null {
  if (narrowing === null) return null;
  const { since, until, attachments } = narrowing;
  const parts = [
    ...narrowable.lists.flatMap(({ scope: list, title, none }) => {
      const ids = narrowing[list];
      if (ids !== null) return [`${title}: ${ids.length}`];
      return none === 'nothing' ? [`${title}: none`] : [];
    }),
    ...(since === null ? [] : [`since ${since}`]),
    ...(until === null ? [] : [`until ${until}`]),
    ...(narrowable.storesFiles && !attachments ? ['no attachments'] : []),
  ];
  return parts.length === 0 ? 'everything' : parts.join(', ');
}

function cells(connector: Listed): readonly (string | null)[] {
  return [
    connector.title,
    connector.kind,
    ...syncCells(connector),
    scope(connector),
  ];
}

const permissions = {
  'full-disk-access': 'Full Disk Access',
  contacts: 'Contacts',
  calendars: 'Calendars',
  reminders: 'Reminders',
} as const;

function reason({ cause }: Failing): string {
  switch (cause.kind) {
    case 'no-access':
      return `it has no access; turn on ${permissions[cause.permission]} for it in System Settings`;
    case 'no-data':
      return 'it has no data on this Mac';
    case 'site-unreachable':
      return `${cause.site} cannot be reached: ${cause.error}`;
    case 'streams':
      return streamFailures(cause.failed);
    case 'every-stream':
    case 'not-connected':
    case 'connection':
    case 'no-google-sign-in':
      return cause.error;
  }
}

// The line that says why a connector does not load completely.
function failure(connector: Listed): readonly string[] {
  if (!('state' in connector)) return [];
  const newest = settled(connector.state);
  return 'cause' in newest ? [`${connector.title}: ${reason(newest)}`] : [];
}

// The status for a person at a terminal, and each connector that changes later
// as one row under it.
export class StatusTable {
  readonly #connectors: Status['connectors'];
  readonly #table: Table;

  constructor(connectors: Status['connectors']) {
    this.#connectors = connectors;
    this.#table = new Table(headers, connectors.map(cells));
  }

  text(): string {
    if (this.#connectors.length === 0) return 'No connectors are available.';
    return [
      this.#table.text(),
      ...this.#connectors.flatMap(failure).map((line) => `\n${line}`),
    ].join('\n');
  }

  changed(status: ConnectorStatus): string {
    return [this.#table.row(cells(status)), ...failure(status)].join('\n');
  }
}
