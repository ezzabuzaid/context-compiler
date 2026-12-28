import { Item } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';
import { ArrowRight } from 'lucide-react';

import { useConnector } from '../../feed-store.ts';

// A connector can have dozens of phases. Of more than these, only those around
// the current one show, and it says which one it is.
const mostShown = 5;

export function SyncPhases({ connector }: { readonly connector: string }) {
  const status = useConnector(connector);
  if (status?.kind !== 'on' || status.state.kind !== 'syncing') return null;
  const { progress } = status.state;
  if (progress.kind === 'unreported') return null;
  const { done, now, later } = progress;
  const count = done.length + 1 + later.length;
  const all = count <= mostShown;
  return (
    <Item variant="outline" render={<ol aria-label="Sync progress" />}>
      {(all ? done : done.slice(-1)).map((phase) => (
        <li
          key={phase}
          className="flex items-center gap-2.5 text-muted-foreground"
        >
          <StatusIndicator status="success">{phase}</StatusIndicator>
          <ArrowRight className="size-3.5" />
        </li>
      ))}
      <li aria-current="step" className="flex items-center gap-2.5">
        <StatusIndicator status="in-progress" className="font-semibold">
          {now}
        </StatusIndicator>
        {!all && (
          <span className="text-muted-foreground tabular-nums">
            {done.length + 1} of {count}
          </span>
        )}
      </li>
      {(all ? later : later.slice(0, 1)).map((phase) => (
        <li
          key={phase}
          className="flex items-center gap-2.5 text-muted-foreground"
        >
          <ArrowRight className="size-3.5" />
          <StatusIndicator status="off">{phase}</StatusIndicator>
        </li>
      ))}
    </Item>
  );
}
