import { SidebarMenuItem } from '@zukhruf/shadcn';
import { memo } from 'react';

import { ConnectorIcon } from '../../components/connector-icon.tsx';
import { ConnectorMark } from '../../components/connector-mark.tsx';
import { useKnownConnector } from '../../feed-store.ts';
import { SidebarLink } from './sidebar-link.tsx';

// memo: the groups render at each change, and a row only when its own
// connector or the route changed.
export const ConnectorLink = memo(function ConnectorLink({
  connector,
}: {
  readonly connector: string;
}) {
  const known = useKnownConnector(connector);
  if (known === undefined) return null;
  return (
    <SidebarMenuItem>
      <SidebarLink to={`/connectors/${connector}`}>
        <span data-kind={known.kind} className="data-[kind=off]:opacity-50">
          <ConnectorIcon title={known.title} size="sm" />
        </span>
        <span
          data-kind={known.kind}
          className="me-auto truncate data-[kind=off]:text-muted-foreground group-data-active/menu-button:data-[kind=off]:text-inherit"
        >
          {known.title}
        </span>
        <ConnectorMark connector={connector} />
      </SidebarLink>
    </SidebarMenuItem>
  );
});
