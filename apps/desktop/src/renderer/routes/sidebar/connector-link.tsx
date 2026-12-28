import { SidebarMenuItem } from '@zukhruf/shadcn';
import { memo } from 'react';

import { ConnectorIcon } from '../../components/connector-icon.tsx';
import { ConnectorMark } from '../../components/connector-mark.tsx';
import { useConnectorStatus } from '../../components/use-connector-status.ts';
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
  // The status and not the feed's kind: a connector that is being turned on is
  // still off in the feed, and its row is no longer dimmed.
  const { status } = useConnectorStatus(connector);
  if (known === undefined) return null;
  return (
    <SidebarMenuItem>
      <SidebarLink to={`/connectors/${connector}`}>
        <span data-status={status} className="data-[status=off]:opacity-50">
          <ConnectorIcon title={known.title} size="sm" />
        </span>
        <span
          data-status={status}
          className="me-auto truncate data-[status=off]:text-muted-foreground group-data-active/menu-button:data-[status=off]:text-inherit"
        >
          {known.title}
        </span>
        <ConnectorMark connector={connector} />
      </SidebarLink>
    </SidebarMenuItem>
  );
});
