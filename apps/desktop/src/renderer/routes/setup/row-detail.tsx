import { ItemFooter } from '@zukhruf/shadcn';
import type { ReactNode } from 'react';

// What a row opens with while it needs the user, under its words.
export function RowDetail({ children }: { readonly children: ReactNode }) {
  return (
    <ItemFooter>
      <div className="ms-10.5 flex-1 rounded-md bg-muted px-3 py-2">
        {children}
      </div>
    </ItemFooter>
  );
}
