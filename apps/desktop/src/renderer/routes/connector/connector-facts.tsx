import type { Currency } from '../../../contract/connectors.ts';
import { Moment } from '../../components/moment.tsx';
import { useConnector, useSettledState } from '../../feed-store.ts';

export function ConnectorFacts({ connector }: { readonly connector: string }) {
  const status = useConnector(connector);
  const settled = useSettledState(connector);
  if (status?.kind === 'off')
    return status.kept.kind === 'data' ? <span>Data kept</span> : null;
  if (settled === undefined) return null;
  if (settled.kind === 'waiting') return <span>Never synced</span>;
  return (
    <>
      {settled.kind !== 'synced' && (
        <span>
          Failing since <Moment at={settled.failingSince} />
        </span>
      )}
      {settled.loaded === null ? (
        <span>Never synced</span>
      ) : (
        <>
          <DataAsOf currency={settled.loaded.currency} />
          <span>
            Last sync <Moment at={settled.loaded.lastSuccessAt} />
          </span>
        </>
      )}
    </>
  );
}

function DataAsOf({ currency }: { readonly currency: Currency }) {
  if (currency.kind === 'live') return null;
  return (
    <span>
      Data from <Moment at={currency.at} />
    </span>
  );
}
