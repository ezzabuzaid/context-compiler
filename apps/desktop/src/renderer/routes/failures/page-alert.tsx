import { Alert, AlertTitle } from '@zukhruf/shadcn';

import { RetryFeedButton } from '../../components/retry-feed-button.tsx';
import { AlertRow } from './alert-row.tsx';

// The one look of a failure of the whole window, on one line.
export function PageAlert({
  title,
  error,
}: {
  readonly title: string;
  readonly error: string;
}) {
  return (
    <Alert variant="destructive">
      <AlertRow action={<RetryFeedButton />}>
        <AlertTitle>
          {title}{' '}
          <span className="font-normal wrap-anywhere whitespace-pre-line">
            {error}
          </span>
        </AlertTitle>
      </AlertRow>
    </Alert>
  );
}
