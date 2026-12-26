import { connectors, dayBefore, lastSync, off, on } from './connectors.ts';
import { feed } from './feed.ts';
import type { State } from './state.ts';

// Every failure here started at the last sync, after a day that loaded.
const failing = {
  loaded: { lastSuccessAt: dayBefore, currency: { kind: 'live' } },
  failingSince: lastSync,
  endedAt: lastSync,
} as const;

const noGoogleSignIn = {
  kind: 'partial',
  ...failing,
  cause: {
    kind: 'no-google-sign-in',
    error:
      'icsAttachments: Google asks for your consent, which the background watch cannot show. Run sync --connector calendar in a terminal to sign in.',
  },
} as const;

const contactsWithoutAccess = on('contacts', {
  kind: 'failed',
  ...failing,
  cause: { kind: 'no-access', permission: 'contacts' },
});

export const states: Readonly<Record<string, State>> = {
  'partly-failed': {
    route: '/connectors/mail',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('mail', {
            kind: 'partial',
            ...failing,
            cause: {
              kind: 'streams',
              of: 42,
              failed: [
                {
                  stream: 'attachmentText',
                  state: 'failed',
                  error: 'the speech model file is missing',
                },
                {
                  stream: 'threadSummaries',
                  state: 'failed',
                  error: 'timeout',
                },
              ],
            },
          }),
        ),
      }),
    },
    answers: { 'sync --connector mail': { kind: 'hangs' } },
    press: [],
    shows: { role: 'alert', name: '2 of 42 streams failed.' },
  },
  'partly-loaded-and-failed': {
    route: '/connectors/mail',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('mail', {
            kind: 'partial',
            ...failing,
            cause: {
              kind: 'streams',
              of: 42,
              failed: [
                {
                  stream: 'attachments',
                  state: 'partial',
                  error: 'The mailbox is locked.',
                },
                {
                  stream: 'threadSummaries',
                  state: 'failed',
                  error: 'timeout',
                },
              ],
            },
          }),
        ),
      }),
    },
    answers: { 'sync --connector mail': { kind: 'hangs' } },
    press: [],
    shows: { role: 'alert', name: '1 of 42 streams failed, 1 partly loaded.' },
  },
  'connection-failed': {
    route: '/connectors/mail',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('mail', {
            kind: 'partial',
            ...failing,
            cause: {
              kind: 'connection',
              error: 'database is locked (SQLITE_BUSY)',
            },
          }),
        ),
      }),
    },
    answers: { 'sync --connector mail': { kind: 'hangs' } },
    press: [],
    shows: { role: 'alert', name: 'One connection failed.' },
  },
  // Everything but the attachments loaded.
  'google-sign-in-missing': {
    route: '/connectors/calendar',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(on('calendar', noGoogleSignIn)),
        google: { kind: 'signed-out', connectors: ['calendar'] },
      }),
    },
    answers: { 'google sign-in': { kind: 'hangs' } },
    press: [],
    shows: { role: 'button', name: 'Sign In' },
  },
  // The user signed in after the pass that lacked it.
  'google-signed-in-since': {
    route: '/connectors/calendar',
    feed: {
      kind: 'follows',
      lines: feed({ connectors: connectors(on('calendar', noGoogleSignIn)) }),
    },
    answers: { 'sync --connector calendar': { kind: 'hangs' } },
    press: [],
    shows: { role: 'heading', name: 'Calendar' },
  },
  'no-access': {
    route: '/connectors/contacts',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(contactsWithoutAccess),
        missing: ['contacts'],
      }),
    },
    answers: {},
    press: [],
    shows: {
      role: 'alert',
      name: 'Contacts access is off for Context Compiler.',
    },
  },
  // The user granted it after the pass that failed without it.
  'no-access-granted': {
    route: '/connectors/contacts',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(contactsWithoutAccess),
      }),
    },
    answers: { 'sync --connector contacts': { kind: 'hangs' } },
    press: [],
    shows: {
      role: 'alert',
      name: 'Contacts access was off for Context Compiler.',
    },
  },
  'no-data': {
    route: '/connectors/arc',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('arc', {
            kind: 'failed',
            loaded: null,
            failingSince: lastSync,
            endedAt: lastSync,
            cause: { kind: 'no-data' },
          }),
        ),
      }),
    },
    answers: {
      'disable arc': {
        kind: 'prints',
        lines: [],
        then: [{ type: 'connector', status: off('arc', { kind: 'nothing' }) }],
      },
    },
    press: [],
    shows: { role: 'alert', name: 'Arc has no data on this Mac.' },
  },
  'site-unreachable': {
    route: '/connectors/opensooq',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('opensooq', {
            kind: 'failed',
            ...failing,
            cause: {
              kind: 'site-unreachable',
              site: 'opensooq.com',
              error: 'getaddrinfo ENOTFOUND opensooq.com',
            },
          }),
        ),
      }),
    },
    answers: { 'sync --connector opensooq': { kind: 'hangs' } },
    press: [],
    shows: { role: 'alert', name: 'Cannot read opensooq.com.' },
  },
  'every-stream-failed': {
    route: '/connectors/mail',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('mail', {
            kind: 'failed',
            ...failing,
            cause: {
              kind: 'every-stream',
              error: 'database is locked (SQLITE_BUSY)',
            },
          }),
        ),
      }),
    },
    answers: { 'sync --connector mail': { kind: 'hangs' } },
    press: [],
    shows: { role: 'alert', name: 'Every stream failed.' },
  },
  // An update replaced the streams of the pass that failed.
  'pass-failed': {
    route: '/connectors/mail',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('mail', {
            kind: 'failed',
            ...failing,
            cause: {
              kind: 'connection',
              error: 'database is locked (SQLITE_BUSY)',
            },
          }),
        ),
      }),
    },
    answers: { 'sync --connector mail': { kind: 'hangs' } },
    press: [],
    shows: { role: 'alert', name: 'Mail could not sync.' },
  },
  'not-connected': {
    route: '/connectors/mail',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('mail', {
            kind: 'failed',
            loaded: failing.loaded,
            failingSince: failing.failingSince,
            cause: {
              kind: 'not-connected',
              error:
                "EACCES: permission denied, open '/Users/me/Library/Application Support/Context Compiler/Imports/mail/attachments/index.sqlite'",
            },
          }),
        ),
      }),
    },
    answers: { 'sync --connector mail': { kind: 'hangs' } },
    press: [],
    shows: { role: 'alert', name: 'Mail could not start.' },
  },
  'status-changes': {
    route: '/connectors/mail',
    feed: {
      kind: 'follows',
      lines: [
        ...feed(),
        {
          type: 'connector',
          status: on('mail', {
            kind: 'partial',
            loaded: { lastSuccessAt: lastSync, currency: { kind: 'live' } },
            failingSince: lastSync,
            endedAt: lastSync,
            cause: {
              kind: 'streams',
              of: 3,
              failed: [
                {
                  stream: 'attachments',
                  state: 'failed',
                  error: 'The mailbox is locked.',
                },
              ],
            },
          }),
        },
      ],
    },
    answers: {},
    press: [],
    shows: { role: 'alert', name: 'The mailbox is locked.' },
  },
  'warehouse-down': {
    route: '/',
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
    shows: { role: 'alert', name: 'connect ECONNREFUSED 127.0.0.1:5432' },
  },
  'feed-ends': {
    route: '/',
    feed: {
      kind: 'fails',
      lines: feed(),
      message: 'The settings are locked by another program.',
    },
    answers: {},
    press: [],
    shows: {
      role: 'alert',
      name: 'The settings are locked by another program.',
    },
  },
  'wrong-shape': {
    route: '/',
    feed: {
      kind: 'misprints',
      json: {
        type: 'snapshot',
        warehouse: 'reachable',
        connectors: [
          {
            ...on('notes', { kind: 'waiting', for: 'first-sync' }),
            state: { kind: 'wating' },
          },
        ],
      },
    },
    answers: {},
    press: [],
    shows: { role: 'button', name: 'Try Again' },
  },
};
