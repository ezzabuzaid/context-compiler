import { Spinner } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import { useInstagramSignIn } from '../../feed-store.ts';

const states = {
  'not-needed': { status: 'neutral', text: 'Not needed: Instagram is off' },
  unknown: {
    status: 'neutral',
    text: 'Cannot tell whether your browser is signed in to Instagram',
  },
  ready: {
    status: 'success',
    text: 'Uses your browser’s Instagram sign-in',
  },
  'signed-out': {
    status: 'warning',
    text: 'Not signed in to Instagram in Chrome, Arc, Dia, Edge or Brave',
  },
} as const;

export function InstagramState() {
  const instagram = useInstagramSignIn();
  if (instagram.kind === 'ended') return null;
  if (instagram.kind === 'reading') return <Spinner />;
  const { status, text } = states[instagram.kind];
  return <StatusIndicator status={status}>{text}</StatusIndicator>;
}
