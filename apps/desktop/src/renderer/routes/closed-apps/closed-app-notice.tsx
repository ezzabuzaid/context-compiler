import { Alert, AlertDescription, AlertTitle } from '@zukhruf/shadcn';

import { Moment } from '../../components/moment.tsx';
import { OpenAppButton } from '../../components/open-app-button.tsx';
import { useSettledState } from '../../feed-store.ts';
import { closedApp } from './closed-app.ts';

export function ClosedAppNotice({ connector }: { readonly connector: string }) {
  const settled = useSettledState(connector);
  const closed = settled === undefined ? null : closedApp(settled);
  if (closed === null) return null;
  return (
    <Alert>
      <AlertTitle>
        {closed.app} is closed · Data from <Moment at={closed.at} />
      </AlertTitle>
      <AlertDescription>
        <div className="flex flex-col items-start gap-2">
          <OpenAppButton connector={connector} app={closed.app} />
        </div>
      </AlertDescription>
    </Alert>
  );
}
