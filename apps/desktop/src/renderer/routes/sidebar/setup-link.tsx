import { SidebarMenuBadge, SidebarMenuItem } from '@zukhruf/shadcn';
import { Settings } from 'lucide-react';
import { useId } from 'react';

import { useSetupCount } from '../../feed-store.ts';
import { SidebarLink } from './sidebar-link.tsx';

export function SetupLink() {
  const count = useSetupCount();
  const badgeId = useId();
  const counted = count !== undefined && count > 0;
  return (
    <SidebarMenuItem>
      <SidebarLink to="/setup" aria-describedby={counted ? badgeId : undefined}>
        <Settings />
        Setup
      </SidebarLink>
      {counted && (
        <SidebarMenuBadge id={badgeId}>
          {count}
          <span className="sr-only"> to set up</span>
        </SidebarMenuBadge>
      )}
    </SidebarMenuItem>
  );
}
