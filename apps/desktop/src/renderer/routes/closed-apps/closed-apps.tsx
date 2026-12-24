import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';
import { Link } from 'react-router';

import { settled } from '../../../contract/settled.ts';
import { ConnectorIcon } from '../../components/connector-icon.tsx';
import { Moment } from '../../components/moment.tsx';
import { OpenAppButton } from '../../components/open-app-button.tsx';
import { useImports } from '../../feed-store.ts';
import { closedApp } from './closed-app.ts';

export function ClosedApps() {
  const imports = useImports();
  if (imports.kind !== 'reachable') return null;
  const rows = imports.connectors
    .values()
    .flatMap((connector) => {
      if (connector.kind === 'off') return [];
      const closed = closedApp(settled(connector.state));
      return closed === null ? [] : [{ connector, closed }];
    })
    .toArray();
  if (rows.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-medium">Closed apps</h3>
      <ItemGroup>
        {rows.map(({ connector: { connector, title }, closed }) => (
          <Item key={connector} role="listitem" variant="outline">
            <ItemMedia>
              <ConnectorIcon title={title} size="default" />
            </ItemMedia>
            <ItemContent>
              <ItemTitle>
                <Link to={`/connectors/${connector}`}>{title}</Link>
              </ItemTitle>
              <ItemDescription>
                {closed.app} is closed · Data from <Moment at={closed.at} />
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <OpenAppButton connector={connector} app={closed.app} />
            </ItemActions>
          </Item>
        ))}
      </ItemGroup>
    </section>
  );
}
