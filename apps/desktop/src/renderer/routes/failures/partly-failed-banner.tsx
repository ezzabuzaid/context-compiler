import { Alert, AlertDescription, AlertTitle } from '@zukhruf/shadcn';
import { TriangleAlert } from 'lucide-react';

import type { SettledState } from '../../../contract/connectors.ts';
import { SyncButton } from '../sync/sync-button.tsx';

export function PartlyFailedBanner({
  cause,
}: {
  readonly cause: Extract<SettledState, { kind: 'partial' }>['cause'];
}) {
  return (
    <Alert>
      <TriangleAlert />
      <AlertTitle>
        {cause.kind === 'streams'
          ? `${String(cause.failed.length)} of ${String(cause.of)} streams failed.`
          : 'One connection failed.'}
      </AlertTitle>
      <AlertDescription>
        <div className="flex flex-col items-start gap-2">
          {cause.kind === 'streams' ? (
            <ul>
              {cause.failed.map(({ stream, error }) => (
                <li key={stream}>
                  {stream}: {error}
                </li>
              ))}
            </ul>
          ) : (
            <p>{cause.error}</p>
          )}
          <SyncButton>Try Again</SyncButton>
        </div>
      </AlertDescription>
    </Alert>
  );
}
