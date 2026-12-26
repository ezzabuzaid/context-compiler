import { Spinner } from '@zukhruf/shadcn';

import { PageHeadline } from '../../components/page-headline.tsx';
import {
  useFirstRun,
  useGoogleAccount,
  useImports,
  useInstagramSignIn,
  usePermissions,
  useSetupCount,
  useVoiceNotes,
} from '../../feed-store.ts';

export function SetupHeadline() {
  const imports = useImports();
  const firstRun = useFirstRun();
  const count = useSetupCount();
  if (imports.kind === 'ended') return null;
  if (!firstRun && count === undefined) return <Spinner />;
  return (
    <PageHeadline
      headline={
        firstRun
          ? 'Get started'
          : count === 0
            ? 'Ready'
            : `${String(count)} to set up`
      }
    >
      {firstRun ? (
        'Grant access and connect the warehouse, then turn on connectors'
      ) : (
        <ReadyCount />
      )}
    </PageHeadline>
  );
}

// Counts the rows below: those with a tick, of those with a tick or a warning.
// What is off, or asks for nothing, is in neither.
function ReadyCount() {
  const imports = useImports();
  const permissions = usePermissions();
  const voiceNotes = useVoiceNotes();
  const google = useGoogleAccount();
  const instagram = useInstagramSignIn();
  const asking = useSetupCount();
  if (asking === undefined) return null;
  const ready = [
    permissions.kind === 'read' &&
      permissions.all.every(({ granted }) => granted),
    imports.kind === 'reachable',
    voiceNotes.kind === 'on',
    google.kind === 'signed-in',
    instagram.kind === 'ready',
  ].filter(Boolean).length;
  return (
    <>
      {ready} of {ready + asking} ready
    </>
  );
}
