import { Spinner } from '@zukhruf/shadcn';

import type { Imports } from '../../../contract/feed.ts';
import { settled } from '../../../contract/settled.ts';
import { PageHeadline } from '../../components/page-headline.tsx';
import { useFirstRun, useImports, useNeedRows } from '../../feed-store.ts';
import { useOverviewAllGood } from './use-overview-all-good.ts';

export function OverviewHeadline() {
  const imports = useImports();
  const firstRun = useFirstRun();
  const allGood = useOverviewAllGood();
  const { length } = useNeedRows();
  if (imports.kind === 'reading') return <Spinner />;
  if (imports.kind === 'ended') return null;
  const total = `${String(countOn(imports))} of ${String(imports.connectors.size)} connectors on`;
  let headline: string;
  if (firstRun) headline = 'Welcome';
  else if (allGood) headline = 'All good';
  // Nothing needs the user, but that is not all good: background sync does not
  // run or was asked to change, a connector waits for its first or its next
  // sync, or a part is not known.
  else if (length === 0) {
    const waiting = countPartlyLoaded(imports);
    return (
      <PageHeadline headline={total}>
        {/* What it lacks is no need, so its next sync loads it. */}
        {waiting > 0 && `${String(waiting)} waiting for next sync`}
      </PageHeadline>
    );
  } else if (length === 1) headline = '1 thing needs you';
  else headline = `${String(length)} things need you`;
  return (
    <PageHeadline headline={headline}>
      {firstRun ? total : summary(imports)}
    </PageHeadline>
  );
}

// Such as "21 on · 1 syncing · 2 failed". While the warehouse is away, nobody
// knows which sync or failed. A failed one that is tried again is in both, as
// it stays in the list below.
function summary(imports: Imports): string {
  const states =
    imports.kind === 'reachable'
      ? imports.connectors
          .values()
          .filter((connector) => connector.kind === 'on')
          .map(({ state }) => state)
          .toArray()
      : [];
  const syncing = states.filter(({ kind }) => kind === 'syncing').length;
  const failed = states.filter(
    (state) => settled(state).kind === 'failed',
  ).length;
  return [
    `${String(countOn(imports))} on`,
    ...(syncing > 0 ? [`${String(syncing)} syncing`] : []),
    ...(failed > 0 ? [`${String(failed)} failed`] : []),
  ].join(' · ');
}

function countPartlyLoaded(imports: Imports): number {
  if (imports.kind !== 'reachable') return 0;
  return imports.connectors
    .values()
    .filter(
      (connector) =>
        connector.kind === 'on' && connector.state.kind === 'partial',
    )
    .toArray().length;
}

function countOn({ connectors }: Imports): number {
  return connectors
    .values()
    .filter(({ kind }) => kind === 'on')
    .toArray().length;
}
