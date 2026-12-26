import type { GoogleAccount } from './setup.ts';

// The state of the Google account, in short.
export const googleStates: Readonly<Record<GoogleAccount['kind'], string>> = {
  'not-needed': 'Not needed',
  'signed-in': 'Signed in',
  'no-client': 'Not set up',
  'signed-out': 'Signed out',
  expired: 'Sign-in expired',
};

const attachments = 'attachments from Drive and Gmail';

// What the connectors of these titles load with the account.
export function googleGain(titles: readonly string[]): string {
  return `${titles.join(', ')} ${attachments}`;
}

// What they lose while nobody is signed in.
export function googleLoss(titles: readonly string[]): string {
  return `${titles.join(', ')} cannot download ${attachments}`;
}
