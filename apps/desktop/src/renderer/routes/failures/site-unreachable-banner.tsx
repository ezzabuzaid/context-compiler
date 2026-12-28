import { SyncButton } from '../sync/sync-button.tsx';
import { BannerError } from './banner-error.tsx';
import { Banner } from './banner.tsx';

export function SiteUnreachableBanner({
  site,
  error,
}: {
  readonly site: string;
  readonly error: string;
}) {
  return (
    <Banner
      variant="destructive"
      title={`Cannot read ${site}.`}
      action={<SyncButton variant="default">Try Again</SyncButton>}
    >
      <BannerError error={error} />
    </Banner>
  );
}
