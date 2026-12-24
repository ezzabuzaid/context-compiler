import { ItemGroup } from '@zukhruf/shadcn';

import { useGoogleAccount, useInstagramSignIn } from '../../feed-store.ts';
import { GoogleAccountRow } from './google-account-row.tsx';
import { InstagramRow } from './instagram-row.tsx';

// The rows of Setup that this connector uses.
export function SetupRequirement({
  connector,
}: {
  readonly connector: string;
}) {
  const google = useGoogleAccount();
  const instagram = useInstagramSignIn();
  const usesGoogle =
    'connectors' in google && google.connectors.includes(connector);
  const usesInstagram =
    'connectors' in instagram && instagram.connectors.includes(connector);
  if (!usesGoogle && !usesInstagram) return null;
  return (
    <ItemGroup>
      {usesGoogle && <GoogleAccountRow />}
      {usesInstagram && <InstagramRow />}
    </ItemGroup>
  );
}
