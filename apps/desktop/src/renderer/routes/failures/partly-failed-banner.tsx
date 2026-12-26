import { Alert, AlertDescription, AlertTitle } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';
import { TriangleAlert } from 'lucide-react';

import type { PartialCause } from '../../../contract/connectors.ts';
import { streamCounts } from '../../../contract/stream-counts.ts';
import { SyncButton } from '../sync/sync-button.tsx';
import { BannerAction } from './banner-action.tsx';

const states = {
  failed: { status: 'error', text: 'failed' },
  partial: { status: 'warning', text: 'partly loaded' },
} as const;

export function PartlyFailedBanner({
  cause,
}: {
  readonly cause: Extract<PartialCause, { kind: 'streams' }>;
}) {
  // Two connections of one connector can fail the same stream with one error.
  const failures = new Map(
    cause.failed.map(({ stream, state, error }) => {
      const { status, text } = states[state];
      return [`${stream} ${text}: ${error}`, status];
    }),
  );
  return (
    <Alert>
      <TriangleAlert />
      <AlertTitle>{streamCounts(cause)}.</AlertTitle>
      <AlertDescription>
        <ul className="wrap-anywhere whitespace-pre-line">
          {Array.from(failures, ([failure, status]) => (
            <li key={failure}>
              <StatusIndicator status={status}>{failure}</StatusIndicator>
            </li>
          ))}
        </ul>
        <BannerAction>
          <SyncButton>Try Again</SyncButton>
        </BannerAction>
      </AlertDescription>
    </Alert>
  );
}
