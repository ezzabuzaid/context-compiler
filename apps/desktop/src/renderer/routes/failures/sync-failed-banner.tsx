import { SyncButton } from '../sync/sync-button.tsx';
import { BannerError } from './banner-error.tsx';
import { Banner } from './banner.tsx';

export function SyncFailedBanner({
  title,
  error,
}: {
  readonly title: string;
  readonly error: string;
}) {
  return (
    <Banner
      variant="destructive"
      title={`${title} could not sync.`}
      action={<SyncButton variant="default">Try Again</SyncButton>}
    >
      <BannerError error={error} />
    </Banner>
  );
}
