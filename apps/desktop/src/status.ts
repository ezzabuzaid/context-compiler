import type { Status, StatusChange } from './desktop-api.ts';

// The status after a change. The main process and the page both fold with it,
// so they hold the same status. A change to one connector keeps the objects of
// the others, which is how the page knows that they did not change.
export function afterChange(status: Status, change: StatusChange): Status {
  if (change.kind !== 'changed') return change;
  // A page that just loaded can get a change before the whole status.
  if (status.kind !== 'live') return status;
  const { connector } = change;
  return {
    kind: 'live',
    connectors: new Map(status.connectors).set(connector.connector, connector),
  };
}
