import { SyncButton } from '../sync/sync-button.tsx';
import { BannerError } from './banner-error.tsx';
import { Banner } from './banner.tsx';

export function EveryStreamFailedBanner({ error }: { readonly error: string }) {
  return (
    <Banner
      variant="destructive"
      title="Every stream failed."
      action={<SyncButton variant="default">Try Again</SyncButton>}
    >
      <BannerError error={error} />
    </Banner>
  );
}
