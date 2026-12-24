import { Spinner } from '@zukhruf/shadcn';

import {
  useAllGood,
  useFirstRun,
  useImports,
  useNeeds,
} from '../../feed-store.ts';

export function OverviewHeadline() {
  const imports = useImports();
  const firstRun = useFirstRun();
  const allGood = useAllGood();
  const { length } = useNeeds();
  if (imports.kind === 'reading') return <Spinner />;
  if (imports.kind === 'ended') return null;
  const on = imports.connectors
    .values()
    .filter(({ kind }) => kind === 'on')
    .toArray().length;
  const count = `${String(on)} of ${String(imports.connectors.size)} connectors on`;
  let headline: string;
  if (firstRun) headline = 'Welcome';
  else if (allGood) headline = 'All good';
  // Nothing needs the user, but that is not all good: background sync does not
  // run, a connector has never loaded, or a part is not known.
  else if (length === 0)
    return <h2 className="text-xl font-semibold">{count}</h2>;
  else if (length === 1) headline = '1 thing needs you';
  else headline = `${String(length)} things need you`;
  return (
    <div>
      <h2 className="text-xl font-semibold">{headline}</h2>
      <p className="text-muted-foreground">{count}</p>
    </div>
  );
}
