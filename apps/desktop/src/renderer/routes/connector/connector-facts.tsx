import type { ReactNode } from 'react';

import type { Currency, Loaded } from '../../../contract/connectors.ts';
import { Moment } from '../../components/moment.tsx';
import { useConnector, useSettledState } from '../../feed-store.ts';

export function ConnectorFacts({ connector }: { readonly connector: string }) {
  const status = useConnector(connector);
  const settled = useSettledState(connector);
  if (status?.kind === 'off')
    return status.kept.kind === 'data' ? <Fact>Data kept</Fact> : null;
  if (settled === undefined) return null;
  switch (settled.kind) {
    // ConnectorState says that it waits for its first sync.
    case 'waiting':
      return null;
    case 'synced': {
      const { currency, lastSuccessAt } = settled.loaded;
      return currency.kind === 'live' ? (
        <Fact>
          Last sync <Moment at={lastSuccessAt} />
        </Fact>
      ) : (
        <DataFrom currency={currency} />
      );
    }
    case 'partial':
    case 'failed':
      // It did not fail: it waits for the user, as ConnectorState says.
      if (settled.cause.kind === 'no-google-sign-in')
        return settled.loaded && <LastLoad loaded={settled.loaded} />;
      return (
        <>
          <Fact>
            <span
              className={
                settled.kind === 'failed' ? 'text-destructive' : undefined
              }
            >
              Failing since <Moment at={settled.failingSince} />
            </span>
          </Fact>
          {settled.loaded !== null && <LastLoad loaded={settled.loaded} />}
          {/* A partial pass did load data. */}
          {settled.loaded === null && settled.kind === 'failed' && (
            <Fact>Never synced</Fact>
          )}
        </>
      );
  }
}

// Of a connector whose newest pass did not load all of it.
function LastLoad({ loaded }: { readonly loaded: Loaded }) {
  return (
    <>
      <DataFrom currency={loaded.currency} />
      <Fact>
        Last sync <Moment at={loaded.lastSuccessAt} />
      </Fact>
    </>
  );
}

// The time of a closed app is in ClosedAppNotice, beside the button that opens
// the app.
function DataFrom({ currency }: { readonly currency: Currency }) {
  if (currency.kind !== 'as-of') return null;
  return (
    <Fact>
      Data from <Moment at={currency.at} />
    </Fact>
  );
}

// ConnectorHeader hides the separator of a fact that starts a line, so its
// width is the inset of that row.
function Fact({ children }: { readonly children: ReactNode }) {
  return (
    <span className="flex">
      <span aria-hidden="true" className="w-4 shrink-0 text-center">
        ·
      </span>
      <span>{children}</span>
    </span>
  );
}
