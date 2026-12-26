import { Alert, AlertTitle } from '@zukhruf/shadcn';

import { Moment } from '../../components/moment.tsx';
import { OpenAppButton } from '../../components/open-app-button.tsx';
import { useSettledState } from '../../feed-store.ts';
import { closedApp } from './closed-app.ts';

export function ClosedAppNotice({ connector }: { readonly connector: string }) {
  const settled = useSettledState(connector);
  const closed = settled === undefined ? null : closedApp(settled);
  if (closed === null) return null;
  // status: a closed app is no failure, so it does not interrupt a screen
  // reader as an alert does.
  return (
    <Alert role="status">
      <div className="flex items-baseline gap-2">
        <AlertTitle>
          {closed.app} is closed · Data from <Moment at={closed.at} />
        </AlertTitle>
        {/* A refusal goes below the button, which stays where it was pressed. */}
        <div className="flex flex-1 flex-col items-end gap-2">
          <OpenAppButton connector={connector} app={closed.app} />
        </div>
      </div>
    </Alert>
  );
}
