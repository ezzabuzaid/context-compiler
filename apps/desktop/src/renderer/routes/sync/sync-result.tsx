import { Refusal } from '../../components/refusal.tsx';
import { PartlyLoaded } from './partly-loaded.tsx';
import { RowsLoaded } from './rows-loaded.tsx';
import { SameError } from './same-error.tsx';
import { useSync } from './sync-context.ts';
import { SyncFailed } from './sync-failed.tsx';
import { SyncStopped } from './sync-stopped.tsx';

// How the last Sync of the SyncProvider above ended.
export function SyncResult() {
  const {
    command: { answer, running },
  } = useSync();
  if (answer === null || running) return null;
  if (answer.kind === 'refused') return <Refusal answer={answer} />;
  const outcome = answer.value;
  switch (outcome.kind) {
    case 'loaded':
      return <RowsLoaded rows={outcome.rows} />;
    case 'partial':
      return <PartlyLoaded rows={outcome.rows} error={outcome.error} />;
    case 'failed':
      return outcome.sameAsBefore ? (
        <SameError />
      ) : (
        <SyncFailed error={outcome.error} />
      );
    case 'stopped':
      return <SyncStopped why={outcome.why} />;
  }
}
