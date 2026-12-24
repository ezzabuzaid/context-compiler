import { Alert, AlertDescription, AlertTitle } from '@zukhruf/shadcn';

import { RetryFeedButton } from '../../components/retry-feed-button.tsx';
import { useImports } from '../../feed-store.ts';

export function WarehouseUnreachableAlert() {
  const imports = useImports();
  if (imports.kind !== 'unreachable') return null;
  return (
    <Alert variant="destructive">
      <AlertTitle>Cannot reach the warehouse.</AlertTitle>
      <AlertDescription>
        <div className="flex flex-col items-start gap-2">
          <p>{imports.error}</p>
          <RetryFeedButton />
        </div>
      </AlertDescription>
    </Alert>
  );
}
