import { Avatar, AvatarFallback } from '@zukhruf/shadcn';
import type { ComponentProps } from 'react';

// The first letter, on the one neutral color of the kit. It stands beside the
// title, so a screen reader skips it.
export function ConnectorIcon({
  title,
  size,
}: {
  readonly title: string;
  readonly size: ComponentProps<typeof Avatar>['size'];
}) {
  return (
    <Avatar size={size} aria-hidden="true">
      <AvatarFallback>{title.charAt(0).toUpperCase()}</AvatarFallback>
    </Avatar>
  );
}
