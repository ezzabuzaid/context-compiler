// A stand-in for what the kit lacks: a grouped variant of its ItemGroup
// (zukhruf #11834), whose ItemSeparator may stand in a list (zukhruf #11835).
// Delete this file when the kit has both.
import { ItemSeparator } from '@zukhruf/shadcn';
import type { ComponentProps } from 'react';

// A list drawn as one card. Its rows are the kit's Items without an outline,
// with a GroupedListSeparator between two of them.
export function GroupedList(
  props: Pick<ComponentProps<'div'>, 'aria-labelledby' | 'children'>,
) {
  return (
    <div
      role="list"
      className="flex w-full flex-col rounded-lg border"
      {...props}
    />
  );
}

// It is only seen: a list may own nothing but its items, and they already tell
// a screen reader where a row ends.
export function GroupedListSeparator() {
  return <ItemSeparator aria-hidden className="my-0" />;
}
