import { ItemDescription, ItemTitle } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import type { Instant } from '../../../contract/instant.ts';
import { Moment } from '../../components/moment.tsx';

export function JobRunning({ since }: { readonly since: Instant }) {
  return (
    <>
      <ItemTitle>
        <StatusIndicator status="success">Running</StatusIndicator>
      </ItemTitle>
      <ItemDescription>
        Since <Moment at={since} />
      </ItemDescription>
    </>
  );
}
