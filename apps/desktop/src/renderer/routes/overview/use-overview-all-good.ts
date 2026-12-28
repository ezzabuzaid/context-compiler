import { useBackgroundSyncCommand } from '../../components/background-sync-context.ts';
import { useAllGood } from '../../feed-store.ts';

// Whether the feed says that all is good, and nobody asked for a start, a stop
// or a restart of background sync that the feed does not show yet. The card of
// background sync shows what was asked, and Overview must not disagree with it.
export function useOverviewAllGood(): boolean {
  const allGood = useAllGood();
  const { asked } = useBackgroundSyncCommand();
  return allGood && asked === undefined;
}
