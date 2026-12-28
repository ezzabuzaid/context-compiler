import type { Status } from '@zukhruf/ui';

import {
  useConnector,
  useGoogleAccount,
  useKnownConnector,
} from '../feed-store.ts';
import { useConnectorSwitch } from '../routes/connector-switch/connector-switch-context.ts';

type ConnectorStatus = { readonly status: Status; readonly text: string };

// The one map from a connector's state to its mark and its words. The feed
// calls a connector off until it is turned on, so its command says that it is
// being turned on.
export function useConnectorStatus(id: string): ConnectorStatus {
  const known = useKnownConnector(id);
  const connector = useConnector(id);
  const google = useGoogleAccount();
  const turningOn = useConnectorSwitch(id)?.asked === true;
  if (turningOn) return { status: 'in-progress', text: 'Turning on…' };
  if (known?.kind === 'off') return { status: 'off', text: 'Off' };
  if (connector?.kind !== 'on')
    return { status: 'unknown', text: 'Status unavailable' };
  const { state } = connector;
  switch (state.kind) {
    case 'waiting':
      return {
        status: 'neutral',
        text:
          state.for === 'new-selection'
            ? 'Waiting to import the new selection'
            : 'Waiting for first sync',
      };
    case 'syncing':
      return {
        status: 'in-progress',
        text:
          state.before.kind === 'waiting' &&
          state.before.for === 'new-selection'
            ? 'Importing again with the new selection…'
            : 'Syncing…',
      };
    case 'partial':
      return state.cause.kind === 'no-google-sign-in'
        ? lackedGoogle(google)
        : { status: 'warning', text: 'Partly failed' };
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

function lackedGoogle({
  kind,
}: ReturnType<typeof useGoogleAccount>): ConnectorStatus {
  switch (kind) {
    case 'no-client':
    case 'signed-out':
    case 'expired':
      return { status: 'warning', text: 'Waiting for Google sign-in' };
    // Signed in since, or on without its attachments since. Until the account
    // is read, the sign-in is not known to be missing.
    case 'signed-in':
    case 'not-needed':
    case 'reading':
    case 'ended':
      return { status: 'neutral', text: 'Waiting for next sync' };
  }
}
