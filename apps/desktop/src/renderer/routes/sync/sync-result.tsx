import { PartlyLoaded } from './partly-loaded.tsx';
import { RowsLoaded } from './rows-loaded.tsx';
import { SameError } from './same-error.tsx';
import { useSync } from './sync-context.ts';
import { SyncFailed } from './sync-failed.tsx';
import { SyncStopped } from './sync-stopped.tsx';

// How the last Sync of the SyncProvider above ended. Its button shows a refusal.
export function SyncResult() {
  const { answer } = useSync();
  if (answer?.kind !== 'done') return null;
  const outcome = answer.value;
  switch (outcome.kind) {
    case 'loaded':
      return <RowsLoaded rows={outcome.rows} />;
    case 'partial':
      return <PartlyLoaded outcome={outcome} />;
    case 'failed':
      return outcome.sameAsBefore ? (
        <SameError />
      ) : (
        <SyncFailed outcome={outcome} />
      );
    case 'stopped':
      return <SyncStopped why={outcome.why} />;
  }
}
