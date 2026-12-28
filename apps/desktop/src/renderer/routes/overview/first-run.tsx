import {
  Item,
  ItemActions,
  ItemContent,
  ItemTitle,
  buttonVariants,
} from '@zukhruf/shadcn';
import { Link } from 'react-router';

import { useFirstRun } from '../../feed-store.ts';

export function FirstRun() {
  const firstRun = useFirstRun();
  if (!firstRun) return null;
  return (
    <Item variant="outline">
      <ItemContent>
        <ItemTitle>
          Set up access and the warehouse, then turn on connectors.
        </ItemTitle>
      </ItemContent>
      <ItemActions>
        <Link to="/setup" className={buttonVariants({ size: 'sm' })}>
          Get Started
        </Link>
      </ItemActions>
    </Item>
  );
}
