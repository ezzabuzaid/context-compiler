import { Alert, AlertDescription, AlertTitle } from '@zukhruf/shadcn';
import { TriangleAlert } from 'lucide-react';

import { SyncButton } from '../sync/sync-button.tsx';
import { BannerAction } from './banner-action.tsx';
import { BannerError } from './banner-error.tsx';

export function NotConnectedBanner({
  title,
  error,
}: {
  readonly title: string;
  readonly error: string;
}) {
  return (
    <Alert variant="destructive">
      <TriangleAlert />
      <AlertTitle>{title} could not start.</AlertTitle>
      <AlertDescription>
        <BannerError error={error} />
        <BannerAction>
          <SyncButton>Try Again</SyncButton>
        </BannerAction>
      </AlertDescription>
    </Alert>
  );
}
