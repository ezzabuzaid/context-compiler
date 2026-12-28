import { Item, ItemContent, ItemTitle } from '@zukhruf/shadcn';

import { GoogleAccountAction } from './google-account-action.tsx';
import { GoogleAccountState } from './google-account-state.tsx';
import { RowState } from './row-state.tsx';

export function GoogleAccountRequirement() {
  return (
    <Item role="listitem" variant="outline">
      <ItemContent>
        <ItemTitle>Google account</ItemTitle>
        <RowState>
          <GoogleAccountState />
        </RowState>
      </ItemContent>
      <GoogleAccountAction />
    </Item>
  );
}
