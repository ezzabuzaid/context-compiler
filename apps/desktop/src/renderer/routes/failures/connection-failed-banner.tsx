import { SyncButton } from '../sync/sync-button.tsx';
import { BannerError } from './banner-error.tsx';
import { Banner } from './banner.tsx';

export function ConnectionFailedBanner({ error }: { readonly error: string }) {
  return (
    <Banner
      variant="default"
      title="One connection failed."
      action={<SyncButton variant="default">Try Again</SyncButton>}
    >
      <BannerError error={error} />
    </Banner>
  );
}
