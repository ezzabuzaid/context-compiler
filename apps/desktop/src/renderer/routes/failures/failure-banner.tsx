import type { ReactElement } from 'react';

import type { SettledState } from '../../../contract/connectors.ts';
import { settled } from '../../../contract/settled.ts';
import { useConnector } from '../../feed-store.ts';
import { ConnectionFailedBanner } from './connection-failed-banner.tsx';
import { EveryStreamFailedBanner } from './every-stream-failed-banner.tsx';
import { NoAccessBanner } from './no-access-banner.tsx';
import { NoDataBanner } from './no-data-banner.tsx';
import { NotConnectedBanner } from './not-connected-banner.tsx';
import { PartlyFailedBanner } from './partly-failed-banner.tsx';
import { SiteUnreachableBanner } from './site-unreachable-banner.tsx';
import { SyncFailedBanner } from './sync-failed-banner.tsx';

// By the cause, one banner each. It stays while a retry runs.
export function FailureBanner({ connector }: { readonly connector: string }) {
  const status = useConnector(connector);
  if (status?.kind !== 'on') return null;
  const state = settled(status.state);
  if (state.kind !== 'partial' && state.kind !== 'failed') return null;
  return <Cause connector={connector} title={status.title} state={state} />;
}

// Its return type makes a cause that is not handled an error.
function Cause({
  connector,
  title,
  state: { kind, cause },
}: {
  readonly connector: string;
  readonly title: string;
  readonly state: Extract<SettledState, { kind: 'partial' | 'failed' }>;
}): ReactElement | null {
  switch (cause.kind) {
    case 'streams':
      return <PartlyFailedBanner cause={cause} />;
    case 'connection':
      return kind === 'failed' ? (
        <SyncFailedBanner title={title} error={cause.error} />
      ) : (
        <ConnectionFailedBanner error={cause.error} />
      );
    // No failure of its own: the Google account row under this says whether
    // somebody is signed in, and after that it waits for its next pass.
    case 'no-google-sign-in':
      return null;
    case 'no-access':
      return <NoAccessBanner permission={cause.permission} />;
    case 'no-data':
      return <NoDataBanner connector={connector} title={title} />;
    case 'site-unreachable':
      return <SiteUnreachableBanner site={cause.site} error={cause.error} />;
    case 'every-stream':
      return <EveryStreamFailedBanner error={cause.error} />;
    case 'not-connected':
      return <NotConnectedBanner title={title} error={cause.error} />;
  }
}
