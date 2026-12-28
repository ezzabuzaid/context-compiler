import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';
import { Fragment, useId } from 'react';
import { Link } from 'react-router';

import { settled } from '../../../contract/settled.ts';
import { ConnectorIcon } from '../../components/connector-icon.tsx';
import {
  GroupedList,
  GroupedListSeparator,
} from '../../components/grouped-list.tsx';
import { Moment } from '../../components/moment.tsx';
import { OpenAppButton } from '../../components/open-app-button.tsx';
import { useImports } from '../../feed-store.ts';
import { closedApp } from './closed-app.ts';

export function ClosedApps() {
  const headingId = useId();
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
      <h3 id={headingId} className="ps-1 text-sm font-semibold">
        Closed apps
      </h3>
      <GroupedList aria-labelledby={headingId}>
        {rows.map(({ connector: { connector, title }, closed }, index) => (
          <Fragment key={connector}>
            {index > 0 && <GroupedListSeparator />}
            <Item role="listitem" className="items-start">
              <ItemMedia>
                <ConnectorIcon title={title} size="default" />
              </ItemMedia>
              <ItemContent className="relative flex-initial">
                <ItemTitle>
                  {/* A press on the sentence opens the page too. */}
                  <Link
                    to={`/connectors/${connector}`}
                    className="after:absolute after:inset-0"
                  >
                    {title}
                  </Link>
                </ItemTitle>
                <ItemDescription>
                  {closed.app} is closed · Data from <Moment at={closed.at} />
                </ItemDescription>
              </ItemContent>
              {/* A refusal goes below the button, so nothing in the row moves
                from where it was. mt-2 centers the button on the two lines of
                text. */}
              <ItemActions className="mt-2 flex-1 flex-col items-end">
                <OpenAppButton connector={connector} app={closed.app} />
              </ItemActions>
            </Item>
          </Fragment>
        ))}
      </GroupedList>
    </section>
  );
}
