import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

// What an Alert says, with its button at the end of the row. A refusal goes
// below both, so the button and the icon stay where they were, and starts under
// the words.
export function AlertRow({
  icon: Icon,
  action,
  children,
}: {
  readonly icon?: LucideIcon;
  readonly action: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {Icon !== undefined && (
          <Icon aria-hidden="true" className="size-4 shrink-0" />
        )}
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      {/* An outline button takes the color of the words around it, and in the
          color of a failure it would look destructive. */}
      <div
        className={`contents text-foreground *:has-[[role=alert]]:order-last *:has-[[role=alert]]:max-w-none *:has-[[role=alert]]:basis-full ${Icon === undefined ? '' : '*:has-[[role=alert]]:ps-6'}`}
      >
        {action}
      </div>
    </div>
  );
}
