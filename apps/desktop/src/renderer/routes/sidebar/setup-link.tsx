import {
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@zukhruf/shadcn';
import { Settings } from 'lucide-react';
import { NavLink, useMatch } from 'react-router';

import { useSetupCount } from '../../feed-store.ts';

export function SetupLink() {
  const current = useMatch('/setup') !== null;
  const count = useSetupCount();
  return (
    <SidebarMenuItem>
      <SidebarMenuButton isActive={current} render={<NavLink to="/setup" />}>
        <Settings />
        Setup
      </SidebarMenuButton>
      {count !== undefined && count > 0 && (
        <SidebarMenuBadge>{count}</SidebarMenuBadge>
      )}
    </SidebarMenuItem>
  );
}
