import { Alert, AlertDescription, AlertTitle } from '@zukhruf/shadcn';
import { TriangleAlert } from 'lucide-react';

import { SyncButton } from '../sync/sync-button.tsx';

export function EveryStreamFailedBanner({ error }: { readonly error: string }) {
  return (
    <Alert variant="destructive">
      <TriangleAlert />
      <AlertTitle>Every stream failed.</AlertTitle>
      <AlertDescription>
        <div className="flex flex-col items-start gap-2">
          <p>{error}</p>
          <SyncButton>Try Again</SyncButton>
        </div>
      </AlertDescription>
    </Alert>
  );
}
