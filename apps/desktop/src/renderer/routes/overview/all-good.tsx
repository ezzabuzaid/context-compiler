import { StatusIndicator } from '@zukhruf/ui';

import { useAllGood } from '../../feed-store.ts';

export function AllGood() {
  const allGood = useAllGood();
  if (!allGood) return null;
  return (
    <StatusIndicator status="success">
      Everything on this Mac is loaded.
    </StatusIndicator>
  );
}
