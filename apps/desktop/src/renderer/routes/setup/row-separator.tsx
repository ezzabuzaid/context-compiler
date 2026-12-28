import { ItemSeparator } from '@zukhruf/shadcn';

// The line between two rows. It is only seen: a list may own nothing but its
// items, and they already tell a screen reader where a row ends.
export function RowSeparator() {
  return <ItemSeparator aria-hidden className="my-0" />;
}
