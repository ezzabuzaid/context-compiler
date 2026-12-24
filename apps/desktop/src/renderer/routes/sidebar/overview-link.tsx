import {
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@zukhruf/shadcn';
import { House } from 'lucide-react';
import { NavLink, useMatch } from 'react-router';

import { useNeeds } from '../../feed-store.ts';

export function OverviewLink() {
  const current = useMatch('/') !== null;
  const { length } = useNeeds();
  return (
    <SidebarMenuItem>
      <SidebarMenuButton isActive={current} render={<NavLink to="/" />}>
        <House />
        Overview
      </SidebarMenuButton>
      {length > 0 && <SidebarMenuBadge>{length}</SidebarMenuBadge>}
    </SidebarMenuItem>
  );
}
