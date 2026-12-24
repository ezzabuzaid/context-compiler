import type { ConnectorStatus, Status } from '@workspace/imports';

import { Table } from './table.ts';

const relativeTime = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

function ago(instant: string | null): string {
  if (instant === null) return 'never';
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

// The cells of a connector; one whose passes are not known has no sync cells.
function cells(
  connector: Status['connectors'][number],
): readonly (string | null)[] {
  const synced = 'state' in connector && connector.enabled;
  return [
    connector.title,
    connector.enabled ? 'enabled' : 'disabled',
    synced ? connector.state : '—',
    synced ? ago(connector.lastSuccessAt) : '—',
    synced ? ago(connector.currentAsOf) : '—',
    connector.selection,
  ];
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
      ...this.#connectors.flatMap((connector) =>
        'error' in connector && connector.error !== null
          ? [`\n${connector.title}: ${connector.error}`]
          : [],
      ),
    ].join('\n');
  }

  changed(status: ConnectorStatus): string {
    const row = this.#table.row(cells(status));
    return status.error === null
      ? row
      : `${row}\n${status.title}: ${status.error}`;
  }
}
