import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  Spinner,
} from '@zukhruf/shadcn';

import type { KnownConnector } from '../../../contract/connectors.ts';
import { useImports } from '../../feed-store.ts';
import { ConnectorLink } from './connector-link.tsx';

const groups: readonly {
  readonly group: KnownConnector['group'];
  readonly label: string;
}[] = [
  { group: 'apple', label: 'Apple apps' },
  { group: 'macos', label: 'macOS' },
  { group: 'apps', label: 'Other apps' },
  { group: 'web', label: 'Web' },
  { group: 'own', label: 'Your connectors' },
];

export function ConnectorGroups({ search }: { readonly search: string }) {
  const imports = useImports();
  if (imports.kind === 'reading')
    return (
      <SidebarGroup className="items-center">
        <Spinner />
      </SidebarGroup>
    );
  if (imports.kind === 'ended') return null;
  const wanted = search.trim().toLowerCase();
  const found = imports.connectors
    .values()
    .filter(({ title }) => title.toLowerCase().includes(wanted))
    .toArray();
  if (found.length === 0 && wanted !== '')
    return (
      <p
        role="status"
        className="px-4 py-6 text-center text-sm wrap-anywhere text-muted-foreground"
      >
        No results for “{search}”
      </p>
    );
  return groups.map(({ group, label }) => {
    const members = found
      .filter((connector) => connector.group === group)
      .toSorted((a, b) => a.title.localeCompare(b.title));
    return members.length === 0 ? null : (
      <SidebarGroup key={group}>
        <SidebarGroupLabel>{label}</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            {members.map(({ connector }) => (
              <ConnectorLink key={connector} connector={connector} />
            ))}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    );
  });
}
