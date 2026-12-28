import { Alert, AlertTitle } from '@zukhruf/shadcn';

import { AlertRow } from '../../components/alert-row.tsx';
import { Moment } from '../../components/moment.tsx';
import { OpenAppButton } from '../../components/open-app-button.tsx';
import { useConnector, useSettledState } from '../../feed-store.ts';
import { closedApp } from './closed-app.ts';

export function ClosedAppNotice({ connector }: { readonly connector: string }) {
  const status = useConnector(connector);
  const settled = useSettledState(connector);
  const closed = settled === undefined ? null : closedApp(settled);
  if (closed === null) return null;
  // While it syncs or after it failed, the header says that and not this.
  const inHeader = status?.kind === 'on' && status.state.kind === 'synced';
  // status: a closed app is no failure, so it does not interrupt a screen
  // reader as an alert does.
  return (
    <Alert role="status">
      <AlertRow
        action={<OpenAppButton connector={connector} app={closed.app} />}
      >
        <AlertTitle>
          {!inHeader && `${closed.app} is closed · `}Data from{' '}
          <Moment at={closed.at} />
        </AlertTitle>
      </AlertRow>
    </Alert>
  );
}
