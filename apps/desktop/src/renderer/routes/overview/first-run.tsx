import { buttonVariants } from '@zukhruf/shadcn';
import { Link } from 'react-router';

import { useFirstRun } from '../../feed-store.ts';

export function FirstRun() {
  const firstRun = useFirstRun();
  if (!firstRun) return null;
  return (
    <Link to="/setup" className={`${buttonVariants()} self-start`}>
      Get Started
    </Link>
  );
}
