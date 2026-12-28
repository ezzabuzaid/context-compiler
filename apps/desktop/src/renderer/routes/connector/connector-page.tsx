import { useParams } from 'react-router';

import { useKnownConnector } from '../../feed-store.ts';
import { ClosedAppNotice } from '../closed-apps/closed-app-notice.tsx';
import { ConnectorSwitchProvider } from '../connector-switch/connector-switch-provider.tsx';
import { FailureBanner } from '../failures/failure-banner.tsx';
import { Narrowing } from '../narrowing/narrowing.tsx';
import { SetupRequirement } from '../setup/setup-requirement.tsx';
import { StoredData } from '../stored-data/stored-data.tsx';
import { SyncPhases } from '../sync/sync-phases.tsx';
import { SyncProvider } from '../sync/sync-provider.tsx';
import { SyncResult } from '../sync/sync-result.tsx';
import { ConnectorHeader } from './connector-header.tsx';
import { Coverage } from './coverage.tsx';

export function ConnectorPage() {
  const { connector } = useParams();
  if (connector === undefined) throw new Error('The route has no connector.');
  const known = useKnownConnector(connector);
  // key: the answer of one connector's command never shows on another's page.
  return (
    <SyncProvider key={connector} connector={connector}>
      <div className="flex w-full max-w-4xl flex-col gap-6 px-8 pt-6 pb-8">
        <ConnectorSwitchProvider connector={connector}>
          <ConnectorHeader connector={connector} />
        </ConnectorSwitchProvider>
        <SyncPhases connector={connector} />
        <SyncResult />
        <FailureBanner connector={connector} />
        <ClosedAppNotice connector={connector} />
        <Narrowing connector={connector} />
        <SetupRequirement connector={connector} />
        <Coverage connector={connector} />
        {/* Background sync loads the data of one that is on again. */}
        {known?.kind === 'off' && <StoredData connector={connector} />}
      </div>
    </SyncProvider>
  );
}
