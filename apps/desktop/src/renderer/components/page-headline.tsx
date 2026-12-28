import type { ReactNode } from 'react';

// What a page of the whole Mac says first. Its children are the line under it.
export function PageHeadline({
  headline,
  children,
}: {
  readonly headline: string;
  readonly children?: ReactNode;
}) {
  return (
    <div>
      <h2 className="text-xl font-semibold">{headline}</h2>
      <p className="mt-1 text-sm text-muted-foreground empty:hidden">
        {children}
      </p>
    </div>
  );
}
