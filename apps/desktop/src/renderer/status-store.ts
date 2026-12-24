import { useSyncExternalStore } from 'react';

import type { ConnectorStatus, Status, StatusChange } from '../desktop-api.ts';
import { afterChange } from '../status.ts';

// The status that the main process pushes, held outside React.
class StatusStore {
  #status: Status = { kind: 'connecting' };
  readonly #listeners = new Set<() => void>();

  readonly take = (change: StatusChange): void => {
    this.#status = afterChange(this.#status, change);
    for (const listener of this.#listeners) listener();
  };

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  // The same object until the status changes, or React renders without end.
  readonly status = (): Status => this.#status;
}

export const store = new StatusStore();

export function useStatus(): Status {
  return useSyncExternalStore(store.subscribe, store.status);
}

// Renders its component only when this connector changes; undefined while no
// status is live.
export function useConnector(id: string): ConnectorStatus | undefined {
  return useSyncExternalStore(store.subscribe, () => {
    const status = store.status();
    return status.kind === 'live' ? status.connectors.get(id) : undefined;
  });
}
