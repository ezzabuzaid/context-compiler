import type { Status } from '@zukhruf/ui';

import { useConnector, useKnownConnector } from '../feed-store.ts';

type ConnectorStatus = { readonly status: Status; readonly text: string };

// The one map from a connector's state to its mark and its words.
export function useConnectorStatus(id: string): ConnectorStatus {
  const known = useKnownConnector(id);
  const connector = useConnector(id);
  if (known?.kind === 'off') return { status: 'off', text: 'Off' };
  if (connector?.kind !== 'on')
    return { status: 'unknown', text: 'Status unavailable' };
  const { state } = connector;
  switch (state.kind) {
    case 'waiting':
      return { status: 'neutral', text: 'Waiting for first sync' };
    case 'syncing':
      return { status: 'in-progress', text: 'Syncing…' };
    case 'partial':
      return { status: 'warning', text: 'Partly failed' };
    case 'failed':
      return { status: 'error', text: 'Failed' };
    case 'synced': {
      const { currency } = state.loaded;
      return currency.kind === 'closed'
        ? { status: 'neutral', text: `${currency.app} is closed` }
        : { status: 'success', text: 'Up to date' };
    }
  }
}
