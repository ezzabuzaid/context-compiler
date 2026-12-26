import { Item } from '@zukhruf/shadcn';
import { type ReactNode, useId } from 'react';

// title: in lower case, as the connector names the list. action: what acts on
// the whole section.
export function NarrowingSection({
  title,
  action,
  children,
}: {
  readonly title: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-4">
        <h3 id={headingId} className="font-medium">
          {title.charAt(0).toUpperCase() + title.slice(1)}
        </h3>
        {action}
      </div>
      <Item variant="outline">{children}</Item>
    </section>
  );
}
