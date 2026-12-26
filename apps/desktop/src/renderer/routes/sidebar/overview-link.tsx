import { SidebarMenuBadge, SidebarMenuItem } from '@zukhruf/shadcn';
import { House } from 'lucide-react';
import { useId } from 'react';

import { useNeeds } from '../../feed-store.ts';
import { SidebarLink } from './sidebar-link.tsx';

export function OverviewLink() {
  const { length: count } = useNeeds();
  const badgeId = useId();
  const counted = count > 0;
  return (
    <SidebarMenuItem>
      <SidebarLink to="/" aria-describedby={counted ? badgeId : undefined}>
        <House />
        Overview
      </SidebarLink>
      {counted && (
        <SidebarMenuBadge id={badgeId}>
          {count}
          <span className="sr-only">
            {count === 1 ? ' needs you' : ' need you'}
          </span>
        </SidebarMenuBadge>
      )}
    </SidebarMenuItem>
  );
}
