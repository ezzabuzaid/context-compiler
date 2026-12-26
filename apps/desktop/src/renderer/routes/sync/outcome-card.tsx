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
        className="min-w-0 wrap-anywhere"
      >
        <span className="font-semibold">{title}</span>
        {children !== undefined && (
          <>
            {' '}
            <span className="ms-1 text-muted-foreground">{children}</span>
          </>
        )}
      </StatusIndicator>
    </Item>
  );
}
