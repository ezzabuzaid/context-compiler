import { Item, ItemContent, ItemTitle } from '@zukhruf/shadcn';

import { GoogleAccountAction } from './google-account-action.tsx';
import { GoogleAccountState } from './google-account-state.tsx';

export function GoogleAccountRequirement() {
  return (
    <Item role="listitem" variant="outline">
      <ItemContent>
        <ItemTitle>Google account</ItemTitle>
        <GoogleAccountState />
      </ItemContent>
      <GoogleAccountAction />
    </Item>
  );
}
