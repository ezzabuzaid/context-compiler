import { Alert, AlertDescription, AlertTitle } from '@zukhruf/shadcn';
import { TriangleAlert } from 'lucide-react';

import { RetryFeedButton } from '../../components/retry-feed-button.tsx';
import { useFeed } from '../../feed-store.ts';
import { BannerAction } from './banner-action.tsx';
import { BannerError } from './banner-error.tsx';

export function FeedEndedAlert() {
  const feed = useFeed();
  if (feed.kind !== 'ended') return null;
  return (
    <Alert variant="destructive">
      <TriangleAlert />
      <AlertTitle>The connectors could not be read.</AlertTitle>
      <AlertDescription>
        <BannerError error={feed.message} />
        <BannerAction>
          <RetryFeedButton />
        </BannerAction>
      </AlertDescription>
    </Alert>
  );
}
