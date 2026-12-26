import { ItemActions } from '@zukhruf/shadcn';

import { OpenInstagramButton } from '../../components/open-instagram-button.tsx';
import { useInstagramSignIn } from '../../feed-store.ts';

export function InstagramAction() {
  const instagram = useInstagramSignIn();
  if (instagram.kind !== 'signed-out' && instagram.kind !== 'unknown')
    return null;
  return (
    <ItemActions className="max-w-1/2 flex-col items-end">
      <OpenInstagramButton />
    </ItemActions>
  );
}
