import { StatusIndicator } from '@zukhruf/ui';

import type { PartialCause } from '../../../contract/connectors.ts';
import { streamCounts } from '../../../contract/stream-counts.ts';
import { SyncButton } from '../sync/sync-button.tsx';
import { Banner } from './banner.tsx';

type Streams = Extract<PartialCause, { kind: 'streams' }>;

const states = {
  failed: { status: 'error', text: 'failed' },
  partial: { status: 'warning', text: 'partly loaded' },
} as const;

export function PartlyFailedBanner({ cause }: { readonly cause: Streams }) {
  return (
    <Banner
      variant="default"
      title={`${streamCounts(cause)}.`}
      action={<SyncButton variant="default">Try Again</SyncButton>}
    >
      <ul className="wrap-anywhere whitespace-pre-line">
        {cause.failed.every(({ state }) => state === 'failed') ? (
          <Failed streams={cause.failed} />
        ) : (
          <FailedOrPartlyLoaded streams={cause.failed} />
        )}
      </ul>
    </Banner>
  );
}

// Two connections of one connector can fail the same stream with one error, so
// both lists show each text once.

// The title says that they failed.
function Failed({ streams }: { readonly streams: Streams['failed'] }) {
  const failures = new Set(
    streams.map(({ stream, error }) => `${stream}: ${error}`),
  );
  return Array.from(failures, (failure) => <li key={failure}>{failure}</li>);
}

function FailedOrPartlyLoaded({
  streams,
}: {
  readonly streams: Streams['failed'];
}) {
  const failures = new Map(
    streams.map(({ stream, state, error }) => {
      const { status, text } = states[state];
      return [`${stream} ${text}: ${error}`, status];
    }),
  );
  return Array.from(failures, ([failure, status]) => (
    <li key={failure}>
      <StatusIndicator status={status}>{failure}</StatusIndicator>
    </li>
  ));
}
