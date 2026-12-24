import { SidebarMenuButton, SidebarMenuItem } from '@zukhruf/shadcn';
import { memo } from 'react';
import { NavLink, useMatch } from 'react-router';

import { ConnectorIcon } from '../../components/connector-icon.tsx';
import { ConnectorMark } from '../../components/connector-mark.tsx';
import { useKnownConnector } from '../../feed-store.ts';

// memo: the groups render at each change, and a row only when its own
// connector changed.
export const ConnectorLink = memo(function ConnectorLink({
  connector,
}: {
  readonly connector: string;
}) {
  const current = useMatch(`/connectors/${connector}`) !== null;
  const known = useKnownConnector(connector);
  if (known === undefined) return null;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={current}
        render={<NavLink to={`/connectors/${connector}`} />}
      >
        <ConnectorIcon title={known.title} size="sm" />
        <span className="me-auto truncate">{known.title}</span>
        <ConnectorMark connector={connector} />
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
});
