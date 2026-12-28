import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from '@zukhruf/shadcn';
import { Fragment, useId } from 'react';
import { Link } from 'react-router';

import { settled } from '../../../contract/settled.ts';
import { ConnectorIcon } from '../../components/connector-icon.tsx';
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
      <div
        role="list"
        aria-labelledby={headingId}
        className="flex flex-col rounded-lg border"
      >
        {rows.map(({ connector: { connector, title }, closed }, index) => (
          <Fragment key={connector}>
            {/* Hidden, because a list holds only its items for a screen reader. */}
            {index > 0 && <ItemSeparator aria-hidden="true" className="my-0" />}
            <Item role="listitem" className="items-start">
              <ItemMedia>
                <ConnectorIcon title={title} size="default" />
              </ItemMedia>
              <ItemContent className="flex-initial">
                <ItemTitle>
                  <Link to={`/connectors/${connector}`}>{title}</Link>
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
      </div>
    </section>
  );
}
