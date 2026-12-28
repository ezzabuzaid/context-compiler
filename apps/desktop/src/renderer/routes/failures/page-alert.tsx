import { Alert, AlertTitle } from '@zukhruf/shadcn';

import { AlertRow } from '../../components/alert-row.tsx';
import { RetryFeedButton } from '../../components/retry-feed-button.tsx';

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
      <AlertRow action={<RetryFeedButton variant="default" />}>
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
