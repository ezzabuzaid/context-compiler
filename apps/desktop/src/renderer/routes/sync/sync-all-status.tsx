import { StatusIndicator } from '@zukhruf/ui';

import type { Answer, SyncOutcome } from '../../../contract/desktop.ts';
import { Refusal } from '../../components/refusal.tsx';
import { useImports } from '../../feed-store.ts';
import { useSyncAll } from './sync-all-context.ts';

export function SyncAllStatus() {
  const { state } = useSyncAll();
  return state.kind === 'running' ? (
    <SyncingAll begun={state.begun} />
  ) : (
    <LastSyncAll answer={state.answer} />
  );
}

// How far it is: a connector whose pass ended still counts, since the CLI runs
// only a few passes at a time.
function SyncingAll({ begun }: { readonly begun: ReadonlySet<string> }) {
  const imports = useImports();
  const on =
    imports.kind === 'reachable'
      ? imports.connectors
          .values()
          .filter(({ kind }) => kind === 'on')
          .toArray()
      : [];
  const reached = on.filter(({ connector }) => begun.has(connector)).length;
  return (
    <StatusIndicator
      status="in-progress"
      role="status"
      className="text-sm font-medium text-muted-foreground"
    >
      {reached === 0 ? 'Syncing…' : `Syncing ${reached} of ${on.length}…`}
    </StatusIndicator>
  );
}

function LastSyncAll({
  answer,
}: {
  readonly answer: Answer<readonly SyncOutcome[]> | null;
}) {
  if (answer === null) return null;
  if (answer.kind === 'refused') return <Refusal answer={answer} />;
  const failed = answer.value.filter(({ kind }) => kind === 'failed').length;
  if (failed === 0) return null;
  return (
    <StatusIndicator
      status="error"
      role="status"
      className="text-sm font-medium text-destructive"
    >
      {failed} failed in the last sync
    </StatusIndicator>
  );
}
