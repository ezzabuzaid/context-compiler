import { ItemGroup } from '@zukhruf/shadcn';

import { GoogleAccountRow } from './google-account-row.tsx';
import { InstagramRow } from './instagram-row.tsx';
import { PermissionsRow } from './permissions-row.tsx';
import { SetupHeadline } from './setup-headline.tsx';
import { VoiceNotesRow } from './voice-notes-row.tsx';
import { WarehouseRow } from './warehouse-row.tsx';

export function SetupPage() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6">
      <SetupHeadline />
      <ItemGroup>
        <PermissionsRow />
        <WarehouseRow />
        <VoiceNotesRow />
        <GoogleAccountRow />
        <InstagramRow />
      </ItemGroup>
    </div>
  );
}
