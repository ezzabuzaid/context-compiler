import { Spinner } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import {
  googleGain,
  googleLoss,
  googleStates,
} from '../../../contract/google-words.ts';
import { useGoogleAccount, useImports } from '../../feed-store.ts';

export function GoogleAccountState() {
  const google = useGoogleAccount();
  const imports = useImports();
  if (google.kind === 'ended' || imports.kind === 'ended') return null;
  if (google.kind === 'reading' || imports.kind === 'reading')
    return <Spinner />;
  const users = google.connectors.flatMap(
    (name) => imports.connectors.get(name) ?? [],
  );
  const on = users.filter(({ kind }) => kind === 'on');
  // All can be off: then it is not needed, or the feed says so in a moment.
  const titles = (on.length > 0 ? on : users).map(({ title }) => title);
  const state = googleStates[google.kind];
  switch (google.kind) {
    case 'signed-in':
      return (
        <StatusIndicator status="success">
          {state} · {googleGain(titles)}
        </StatusIndicator>
      );
    case 'no-client':
      return (
        <StatusIndicator status="warning">
          {state} · {googleLoss(titles)}
        </StatusIndicator>
      );
    case 'signed-out':
    case 'expired':
      return <StatusIndicator status="warning">{state}</StatusIndicator>;
    // One that is on is on without its attachments.
    case 'not-needed':
      return (
        <StatusIndicator status="neutral">
          {state}: {titles.join(', ')}{' '}
          {on.length > 0
            ? `${on.length === 1 ? 'loads' : 'load'} no attachments`
            : `${users.length === 1 ? 'is' : 'are'} off`}
        </StatusIndicator>
      );
  }
}
