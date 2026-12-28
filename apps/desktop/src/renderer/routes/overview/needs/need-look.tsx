import { ItemContent, ItemMedia, ItemTitle } from '@zukhruf/shadcn';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { ConnectorIcon } from '../../../components/connector-icon.tsx';

// The icon of a need, its title and what is wrong. A press anywhere on the text
// opens the page of the need, through the one link that a screen reader hears.
export function NeedLook({
  to,
  title,
  beside,
  children,
}: {
  readonly to: string;
  readonly title: string;
  readonly beside?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <>
      <ItemMedia>
        <ConnectorIcon title={title} size="default" />
      </ItemMedia>
      <ItemContent className="relative">
        <ItemTitle>
          <Link to={to} className="after:absolute after:inset-0">
            {title}
          </Link>
          {beside}
        </ItemTitle>
        {children}
      </ItemContent>
    </>
  );
}
