import { SidebarMenuButton } from '@zukhruf/shadcn';
import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { NavLink, useLocation, useMatch } from 'react-router';

// A link of the sidebar to a page. It keeps the query, which holds the search,
// so the list stays filtered while the user goes through it.
export function SidebarLink({
  to,
  'aria-describedby': describedBy,
  children,
}: {
  readonly to: string;
  readonly 'aria-describedby'?: string | undefined;
  readonly children: ReactNode;
}) {
  const current = useMatch(to) !== null;
  const { search } = useLocation();
  const linkRef = useRef<HTMLAnchorElement>(null);
  // The page can open from elsewhere, such as the tray. Not a ref callback:
  // NavLink calls one at each render, which would undo the user's own scroll.
  useLayoutEffect(() => {
    if (current) linkRef.current?.scrollIntoView({ block: 'nearest' });
  }, [current]);
  return (
    <SidebarMenuButton
      className="scroll-my-2"
      isActive={current}
      aria-describedby={describedBy}
      render={<NavLink ref={linkRef} to={{ pathname: to, search }} />}
    >
      {children}
    </SidebarMenuButton>
  );
}
