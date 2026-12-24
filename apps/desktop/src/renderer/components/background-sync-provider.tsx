import type { ReactNode } from 'react';

import type { Feed, OpenFeed } from '../../contract/feed.ts';
import { useCommand } from '../use-command.ts';
import { BackgroundSyncContext } from './background-sync-context.ts';

export function BackgroundSyncProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const command = useCommand(
    (action: 'start' | 'stop' | 'restart') => {
      switch (action) {
        case 'start':
          return window.desktop.startBackgroundSync();
        case 'stop':
          return window.desktop.stopBackgroundSync();
        case 'restart':
          return window.desktop.restartBackgroundSync();
      }
    },
    {
      shown: (feed, { asked, before }) => {
        switch (asked) {
          case 'start':
            return !['reading', 'off'].includes(feed.backgroundSync.kind);
          case 'stop':
            return feed.backgroundSync.kind === 'off';
          case 'restart':
            return restarted(feed, before);
        }
      },
      bookmark: ({ kind }) => kind === 'background',
    },
  );
  return (
    <BackgroundSyncContext value={command}>{children}</BackgroundSyncContext>
  );
}

// The restart of a job that runs always gives another run. A job that did not
// run can look the same after it, and then no line of the feed comes.
function restarted({ backgroundSync: job }: OpenFeed, before: Feed): boolean {
  if (before.kind === 'ended' || before.backgroundSync.kind !== 'running')
    return true;
  const { since } = before.backgroundSync;
  return (
    job.kind !== 'reading' && !(job.kind === 'running' && job.since === since)
  );
}
