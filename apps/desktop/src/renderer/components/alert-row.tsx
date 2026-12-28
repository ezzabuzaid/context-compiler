import type { ReactNode } from 'react';

// What an Alert says, with its button at the end of the row. A refusal goes
// below both, so the button stays where it was pressed.
export function AlertRow({
  action,
  children,
}: {
  readonly action: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="row-span-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <div className="min-w-0 flex-1">{children}</div>
      {/* An outline button takes the color of the words around it, and in the
          color of a failure it would look destructive. */}
      <div className="contents text-foreground *:has-[[role=alert]]:order-last *:has-[[role=alert]]:max-w-none *:has-[[role=alert]]:basis-full">
        {action}
      </div>
    </div>
  );
}
