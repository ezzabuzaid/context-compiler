import { useFeed } from '../../feed-store.ts';
import { PageAlert } from './page-alert.tsx';

export function FeedEndedAlert() {
  const feed = useFeed();
  if (feed.kind !== 'ended') return null;
  return (
    <PageAlert title="The connectors could not be read." error={feed.message} />
  );
}
