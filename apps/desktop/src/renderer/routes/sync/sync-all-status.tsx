import { StatusIndicator } from '@zukhruf/ui';

import type { Answer, SyncOutcome } from '../../../contract/desktop.ts';
import { Refusal } from '../../components/refusal.tsx';

export function SyncAllStatus({
  answer,
  running,
}: {
  readonly answer: Answer<readonly SyncOutcome[]> | null;
  readonly running: boolean;
}) {
  if (running)
    return (
      <StatusIndicator status="in-progress" role="status">
        Syncing…
      </StatusIndicator>
    );
  if (answer === null) return null;
  if (answer.kind === 'refused') return <Refusal answer={answer} />;
  const failed = answer.value.filter(({ kind }) => kind === 'failed').length;
  if (failed === 0) return null;
  return (
    <StatusIndicator status="error" role="status">
      {failed} failed in the last sync
    </StatusIndicator>
  );
}
