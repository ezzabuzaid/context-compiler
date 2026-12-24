import { StatusIndicator } from '@zukhruf/ui';

import { useConnector } from '../../feed-store.ts';

export function SyncPhases({ connector }: { readonly connector: string }) {
  const status = useConnector(connector);
  if (status?.kind !== 'on' || status.state.kind !== 'syncing') return null;
  const { progress } = status.state;
  if (progress.kind === 'unreported') return null;
  return (
    <ol aria-label="Sync progress" className="flex flex-wrap gap-4">
      {progress.done.map((phase) => (
        <li key={phase}>
          <StatusIndicator status="success">{phase}</StatusIndicator>
        </li>
      ))}
      <li aria-current="step">
        <StatusIndicator status="in-progress">{progress.now}</StatusIndicator>
      </li>
      {progress.later.map((phase) => (
        <li key={phase}>
          <StatusIndicator status="neutral">{phase}</StatusIndicator>
        </li>
      ))}
    </ol>
  );
}
