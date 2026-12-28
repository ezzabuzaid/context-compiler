import { useImports } from '../../feed-store.ts';
import { GoogleAccountRow } from './google-account-row.tsx';
import { InstagramRow } from './instagram-row.tsx';
import { PermissionsRow } from './permissions-row.tsx';
import { RowSeparator } from './row-separator.tsx';
import { SetupHeadline } from './setup-headline.tsx';
import { VoiceNotesRow } from './voice-notes-row.tsx';
import { WarehouseRow } from './warehouse-row.tsx';

export function SetupPage() {
  // The feed ends as a whole, and then no row has anything to say.
  const { kind } = useImports();
  if (kind === 'ended') return null;
  return (
    <div className="flex w-full max-w-4xl flex-col gap-6 px-8 pt-6 pb-8">
      <SetupHeadline />
      <div role="list" className="flex flex-col rounded-lg border">
        <PermissionsRow />
        <RowSeparator />
        <WarehouseRow />
        <RowSeparator />
        <VoiceNotesRow />
        <RowSeparator />
        <GoogleAccountRow />
        <RowSeparator />
        <InstagramRow />
      </div>
    </div>
  );
}
