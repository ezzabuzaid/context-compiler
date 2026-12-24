import { useKnownConnector, useSettledState } from '../../feed-store.ts';
import { EveryStreamFailedBanner } from './every-stream-failed-banner.tsx';
import { NoAccessBanner } from './no-access-banner.tsx';
import { NoDataBanner } from './no-data-banner.tsx';
import { NotConnectedBanner } from './not-connected-banner.tsx';
import { PartlyFailedBanner } from './partly-failed-banner.tsx';
import { SiteUnreachableBanner } from './site-unreachable-banner.tsx';

// By the cause, one banner each. It stays while a retry runs.
export function FailureBanner({ connector }: { readonly connector: string }) {
  const known = useKnownConnector(connector);
  const settled = useSettledState(connector);
  if (known === undefined) return null;
  if (settled?.kind === 'partial')
    return <PartlyFailedBanner cause={settled.cause} />;
  if (settled?.kind !== 'failed') return null;
  const { cause } = settled;
  switch (cause.kind) {
    case 'no-access':
      return <NoAccessBanner permission={cause.permission} />;
    case 'no-data':
      return <NoDataBanner connector={connector} title={known.title} />;
    case 'site-unreachable':
      return <SiteUnreachableBanner site={cause.site} error={cause.error} />;
    case 'every-stream':
      return <EveryStreamFailedBanner error={cause.error} />;
    case 'not-connected':
      return <NotConnectedBanner title={known.title} error={cause.error} />;
  }
}
