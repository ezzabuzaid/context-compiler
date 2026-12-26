import { ItemGroup } from '@zukhruf/shadcn';

import { useGoogleAccount, useInstagramSignIn } from '../../feed-store.ts';
import { GoogleAccountRequirement } from './google-account-requirement.tsx';
import { InstagramRequirement } from './instagram-requirement.tsx';

// What this connector needs of Setup. The steps to get there stay in Setup.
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
      {usesGoogle && <GoogleAccountRequirement />}
      {usesInstagram && <InstagramRequirement />}
    </ItemGroup>
  );
}
