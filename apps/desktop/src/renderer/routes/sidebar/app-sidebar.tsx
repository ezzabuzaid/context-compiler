import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
} from '@zukhruf/shadcn';

import { ConnectorSearch } from './connector-search.tsx';
import { OverviewLink } from './overview-link.tsx';
import { SetupLink } from './setup-link.tsx';

export function AppSidebar() {
  return (
    <nav aria-label="Connectors" className="flex min-h-0 flex-1 flex-col">
      <ConnectorSearch>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <OverviewLink />
              <SetupLink />
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </ConnectorSearch>
    </nav>
  );
}
