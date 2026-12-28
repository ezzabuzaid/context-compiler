import {
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';
import { type Status, StatusIndicator } from '@zukhruf/ui';
import type { ReactNode } from 'react';

// The mark beside the title and the line under it. The title says what the mark
// does, so a screen reader skips the mark, and hears a title that will change.
export function JobLook({
  status,
  title,
  children,
}: {
  readonly status: Status;
  readonly title: string;
  readonly children?: ReactNode;
}) {
  return (
    <>
      <ItemMedia aria-hidden="true">
        <StatusIndicator status={status} aria-label={title} />
      </ItemMedia>
      <ItemContent>
        <ItemTitle role={status === 'in-progress' ? 'status' : undefined}>
          {title}
        </ItemTitle>
        {children !== undefined && (
          <ItemDescription>{children}</ItemDescription>
        )}
      </ItemContent>
    </>
  );
}
