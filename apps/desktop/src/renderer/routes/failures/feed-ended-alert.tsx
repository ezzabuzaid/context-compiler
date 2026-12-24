import { Alert, AlertDescription, AlertTitle } from '@zukhruf/shadcn';

import { RetryFeedButton } from '../../components/retry-feed-button.tsx';
import { useFeed } from '../../feed-store.ts';

export function FeedEndedAlert() {
  const feed = useFeed();
  if (feed.kind !== 'ended') return null;
  return (
    <Alert variant="destructive">
      <AlertTitle>The connectors could not be read.</AlertTitle>
      <AlertDescription>
        <div className="flex flex-col items-start gap-2">
          <p>{feed.message}</p>
          <RetryFeedButton />
        </div>
      </AlertDescription>
    </Alert>
  );
}
