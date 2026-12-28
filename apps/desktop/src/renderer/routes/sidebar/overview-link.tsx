import { Badge, SidebarMenuBadge, SidebarMenuItem } from '@zukhruf/shadcn';
import { House } from 'lucide-react';
import { useId } from 'react';

import { useNeedRows } from '../../feed-store.ts';
import { SidebarLink } from './sidebar-link.tsx';

export function OverviewLink() {
  const needs = useNeedRows();
  const badgeId = useId();
  const counted = needs.length > 0;
  const count = (
    <>
      {needs.length}
      <span className="sr-only">
        {needs.length === 1 ? ' needs you' : ' need you'}
      </span>
    </>
  );
  return (
    <SidebarMenuItem>
      <SidebarLink to="/" aria-describedby={counted ? badgeId : undefined}>
        <House />
        Overview
      </SidebarLink>
      {counted && (
        <SidebarMenuBadge id={badgeId}>
          {needs.some(({ kind }) => kind === 'failed') ? (
            <Badge variant="destructive">{count}</Badge>
          ) : (
            count
          )}
        </SidebarMenuBadge>
      )}
    </SidebarMenuItem>
  );
}
