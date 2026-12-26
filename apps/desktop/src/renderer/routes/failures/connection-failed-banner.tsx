import { Alert, AlertDescription, AlertTitle } from '@zukhruf/shadcn';
import { TriangleAlert } from 'lucide-react';

import { SyncButton } from '../sync/sync-button.tsx';
import { BannerAction } from './banner-action.tsx';
import { BannerError } from './banner-error.tsx';

export function ConnectionFailedBanner({ error }: { readonly error: string }) {
  return (
    <Alert>
      <TriangleAlert />
      <AlertTitle>One connection failed.</AlertTitle>
      <AlertDescription>
        <BannerError error={error} />
        <BannerAction>
          <SyncButton>Try Again</SyncButton>
        </BannerAction>
      </AlertDescription>
    </Alert>
  );
}
