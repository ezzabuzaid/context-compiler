import { Item } from '@zukhruf/shadcn';
import { type Status, StatusIndicator } from '@zukhruf/ui';
import type { ReactNode } from 'react';

// The one look of how a sync ended. The named outcomes are built on it. Without
// children the title says all of it.
export function OutcomeCard({
  status,
  title,
  children,
}: {
  readonly status: Status;
  readonly title: string;
  readonly children?: ReactNode;
}) {
  return (
    <Item variant="outline">
      <StatusIndicator
        status={status}
        role="status"
        // The mark and the text are two columns, so each line of a long text
        // starts under the title.
        className="flex min-w-0 wrap-anywhere"
      >
        <span className="min-w-0">
          <span className="font-semibold">{title}</span>
          {children !== undefined && (
            <>
              {' '}
              <span className="ms-1 text-muted-foreground">{children}</span>
            </>
          )}
        </span>
      </StatusIndicator>
    </Item>
  );
}
