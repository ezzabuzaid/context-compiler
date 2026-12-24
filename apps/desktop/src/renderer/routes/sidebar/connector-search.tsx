import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  SidebarContent,
  SidebarHeader,
} from '@zukhruf/shadcn';
import { Search } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import { ConnectorGroups } from './connector-groups.tsx';

// The search box and the groups that it filters. Its children stand between
// them, and no search hides them.
export function ConnectorSearch({
  children,
}: {
  readonly children: ReactNode;
}) {
  const [search, setSearch] = useState('');
  return (
    <>
      <SidebarHeader>
        <InputGroup>
          <InputGroupInput
            type="search"
            placeholder="Search"
            aria-label="Search connectors"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
        </InputGroup>
      </SidebarHeader>
      <SidebarContent>
        {children}
        <ConnectorGroups search={search} />
      </SidebarContent>
    </>
  );
}
