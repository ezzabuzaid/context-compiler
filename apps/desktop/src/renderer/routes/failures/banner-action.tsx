import type { ReactNode } from 'react';

// The button of a banner, under its error or, without one, under its title. An
// outline button takes the color of the words around it, and in the muted color
// of an AlertDescription it would look disabled. first: the alert has 2 px of
// its own between the title and the description.
export function BannerAction({ children }: { readonly children: ReactNode }) {
  return (
    <div className="mt-2 flex flex-col items-start gap-2 text-foreground first:mt-1.5">
      {children}
    </div>
  );
}
