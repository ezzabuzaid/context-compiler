import type {
  Connector,
  Permission,
  SettledState,
} from '../src/contract/connectors.ts';
import {
  connectors,
  lastSync,
  names,
  notNarrowed,
  off,
  on,
} from './connectors.ts';
import { feed } from './feed.ts';
import type { State } from './state.ts';

const instagramSynced = on('instagram', {
  kind: 'synced',
  loaded: { lastSuccessAt: lastSync, currency: { kind: 'live' } },
});

function noAccess(permission: Permission): SettledState {
  return {
    kind: 'failed',
    loaded: null,
    failingSince: lastSync,
    endedAt: lastSync,
    cause: { kind: 'no-access', permission },
  };
}

function onlyOn(
  name: (typeof names)[number],
  permission: Permission,
): readonly Connector[] {
  return names.map((other) =>
    other === name
      ? on(name, noAccess(permission))
      : off(other, { kind: 'nothing' }),
  );
}

export const states: Readonly<Record<string, State>> = {
  'setup-ready': {
    route: '/setup',
    feed: { kind: 'follows', lines: feed() },
    answers: {},
    press: [],
    shows: { role: 'heading', name: 'Ready' },
  },
  'setup-missing': {
    route: '/setup',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('contacts', noAccess('contacts')),
          instagramSynced,
        ),
        missing: ['contacts'],
        google: { kind: 'no-client', connectors: ['calendar'] },
        instagram: { kind: 'signed-out', connectors: ['instagram'] },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'heading', name: '3 to set up' },
  },
  'setup-first': {
    route: '/setup',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: names.map((name) => off(name, { kind: 'nothing' })),
        backgroundSync: { kind: 'off' },
        missing: ['full-disk-access', 'contacts', 'calendars', 'reminders'],
        google: { kind: 'not-needed', connectors: ['calendar'] },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'heading', name: 'Get started' },
  },
  'setup-warehouse-down': {
    route: '/setup',
    feed: {
      kind: 'follows',
      lines: [
        ...feed(),
        {
          type: 'warehouse',
          state: 'unreachable',
          error: 'connect ECONNREFUSED 127.0.0.1:5432',
        },
      ],
    },
    answers: {},
    press: [],
    shows: { role: 'list', name: 'Cannot reach it' },
  },
  // Two missing permissions are one row to set up.
  'setup-two-blocked': {
    route: '/setup',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('calendar', noAccess('calendars')),
          on('contacts', noAccess('contacts')),
        ),
        missing: ['contacts', 'calendars'],
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'heading', name: '1 to set up' },
  },
  // Only Mail is on, and each other connector that needs a missing permission
  // is off.
  'setup-one-blocked': {
    route: '/setup',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: onlyOn('mail', 'full-disk-access'),
        missing: ['full-disk-access', 'contacts', 'calendars', 'reminders'],
        google: { kind: 'not-needed', connectors: ['calendar'] },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'list', name: 'so 1 connector cannot sync' },
  },
  // Full Disk Access is off too, but only connectors that are off need it.
  'setup-contacts-blocked': {
    route: '/setup',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: onlyOn('contacts', 'contacts'),
        missing: ['full-disk-access', 'contacts'],
        google: { kind: 'not-needed', connectors: ['calendar'] },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'list', name: 'Contacts access is off' },
  },
  'no-speech-model': {
    route: '/setup',
    feed: {
      kind: 'follows',
      lines: feed({
        voiceNotes: { kind: 'no-model', connectors: ['messages', 'whatsapp'] },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'list', name: 'Install a speech model' },
  },
  'speech-model-gone': {
    route: '/setup',
    feed: {
      kind: 'follows',
      lines: feed({
        voiceNotes: {
          kind: 'chosen-missing',
          connectors: ['messages', 'whatsapp'],
          chosen: 'Hex:parakeet-unified-en-0.6b',
          models: [],
        },
      }),
    },
    answers: {
      'speech-model off': {
        kind: 'prints',
        lines: [],
        then: [
          {
            type: 'voice-notes',
            voiceNotes: {
              kind: 'no-model',
              connectors: ['messages', 'whatsapp'],
            },
          },
        ],
      },
    },
    press: [],
    shows: { role: 'button', name: 'Turn Off' },
  },
  // The same, but no connector that is on has voice notes, so it asks for
  // nothing.
  'speech-model-gone-unused': {
    route: '/setup',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          off('messages', { kind: 'data' }),
          off('whatsapp', { kind: 'data' }),
        ),
        voiceNotes: {
          kind: 'chosen-missing',
          connectors: ['messages', 'whatsapp'],
          chosen: 'Hex:parakeet-unified-en-0.6b',
          models: [],
        },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'heading', name: 'Ready' },
  },
  'google-expired': {
    route: '/connectors/calendar',
    feed: {
      kind: 'follows',
      lines: feed({ google: { kind: 'expired', connectors: ['calendar'] } }),
    },
    answers: {},
    press: [],
    shows: { role: 'button', name: 'Sign In Again' },
  },
  // Calendar is on, but not for its attachments.
  'calendar-without-attachments': {
    route: '/connectors/calendar',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors({
          ...on('calendar', {
            kind: 'synced',
            loaded: { lastSuccessAt: lastSync, currency: { kind: 'live' } },
          }),
          narrowing: { ...notNarrowed, attachments: false },
        }),
        google: { kind: 'not-needed', connectors: ['calendar'] },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'list', name: 'Calendar loads no attachments' },
  },
  // The CLI cannot tell whether the browser is signed in, which asks the user
  // for nothing.
  'instagram-unknown': {
    route: '/setup',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(instagramSynced),
        instagram: { kind: 'unknown', connectors: ['instagram'] },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'heading', name: 'Ready' },
  },
  'instagram-signed-out': {
    route: '/connectors/instagram',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(instagramSynced),
        instagram: { kind: 'signed-out', connectors: ['instagram'] },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'button', name: 'Open instagram.com' },
  },
};
