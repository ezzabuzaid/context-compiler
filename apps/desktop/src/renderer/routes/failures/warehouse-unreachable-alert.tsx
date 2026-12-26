import { Alert, AlertDescription, AlertTitle } from '@zukhruf/shadcn';
import { TriangleAlert } from 'lucide-react';

import { RetryFeedButton } from '../../components/retry-feed-button.tsx';
import { useImports } from '../../feed-store.ts';
import { BannerAction } from './banner-action.tsx';
import { BannerError } from './banner-error.tsx';

export function WarehouseUnreachableAlert() {
  const imports = useImports();
  if (imports.kind !== 'unreachable') return null;
  return (
    <Alert variant="destructive">
      <TriangleAlert />
      <AlertTitle>Cannot reach the warehouse.</AlertTitle>
      <AlertDescription>
        <BannerError error={imports.error} />
        <BannerAction>
          <RetryFeedButton />
        </BannerAction>
      </AlertDescription>
    </Alert>
  );
}
