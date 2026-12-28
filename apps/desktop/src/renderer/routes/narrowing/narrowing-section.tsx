import { type ReactNode, useId } from 'react';

import { useNarrowing } from './narrowing-context.ts';

// title: in lower case, as the connector names the list. action: what acts on
// the whole section. note: what is said below the card. children: the rows of
// its card.
export function NarrowingSection({
  title,
  action,
  note,
  children,
}: {
  readonly title: string;
  readonly action?: ReactNode;
  readonly note?: ReactNode;
  readonly children: ReactNode;
}) {
  const headingId = useId();
  const { disabled } = useNarrowing();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-4">
        <h3
          id={headingId}
          data-disabled={disabled}
          className="ps-1 text-sm font-semibold data-[disabled=true]:text-muted-foreground"
        >
          {title.charAt(0).toUpperCase() + title.slice(1)}
        </h3>
        {action}
      </div>
      <div className="flex flex-col rounded-lg border">{children}</div>
      {/* With the inset of the heading. */}
      {note !== undefined && <div className="ps-1">{note}</div>}
    </section>
  );
}
