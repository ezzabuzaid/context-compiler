import type { ReactNode } from 'react';

// What a row says of its state. The mark in it keeps its own color.
export function RowState({ children }: { readonly children: ReactNode }) {
  return <div className="text-muted-foreground">{children}</div>;
}
