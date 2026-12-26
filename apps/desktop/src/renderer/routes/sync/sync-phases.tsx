import { Item } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';
import { ArrowRight } from 'lucide-react';

import { useConnector } from '../../feed-store.ts';

// A connector can have dozens of phases, so only those around the current one
// show, and it says which one it is when others are left out.
export function SyncPhases({ connector }: { readonly connector: string }) {
  const status = useConnector(connector);
  if (status?.kind !== 'on' || status.state.kind !== 'syncing') return null;
  const { progress } = status.state;
  if (progress.kind === 'unreported') return null;
  const { done, now, later } = progress;
  const last = done.at(-1);
  const [next] = later;
  return (
    <Item variant="outline" render={<ol aria-label="Sync progress" />}>
      {last !== undefined && (
        <li className="flex items-center gap-2.5 text-muted-foreground">
          <StatusIndicator status="success">{last}</StatusIndicator>
          <ArrowRight className="size-3.5" />
        </li>
      )}
      <li aria-current="step" className="flex items-center gap-2.5">
        <StatusIndicator status="in-progress" className="font-semibold">
          {now}
        </StatusIndicator>
        {(done.length > 1 || later.length > 1) && (
          <span className="text-muted-foreground tabular-nums">
            {done.length + 1} of {done.length + 1 + later.length}
          </span>
        )}
      </li>
      {next !== undefined && (
        <li className="flex items-center gap-2.5 text-muted-foreground">
          <ArrowRight className="size-3.5" />
          <StatusIndicator status="off">{next}</StatusIndicator>
        </li>
      )}
    </Item>
  );
}
