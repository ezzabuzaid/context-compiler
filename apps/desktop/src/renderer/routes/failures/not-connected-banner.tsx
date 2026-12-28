import { SyncButton } from '../sync/sync-button.tsx';
import { BannerError } from './banner-error.tsx';
import { Banner } from './banner.tsx';

export function NotConnectedBanner({
  title,
  error,
}: {
  readonly title: string;
  readonly error: string;
}) {
  return (
    <Banner
      variant="destructive"
      title={`${title} could not start.`}
      action={<SyncButton variant="default">Try Again</SyncButton>}
    >
      <BannerError error={error} />
    </Banner>
  );
}
