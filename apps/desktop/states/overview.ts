import type {
  FailureCause,
  Loaded,
  SettledState,
} from '../src/contract/connectors.ts';
import {
  connectors,
  dayBefore,
  lastSync,
  names,
  off,
  on,
} from './connectors.ts';
import { feed } from './feed.ts';
import type { State } from './state.ts';

const loaded: Loaded = {
  lastSuccessAt: dayBefore,
  currency: { kind: 'live' },
};

// The connectors that need Full Disk Access, as the feed's permissions line
// names them. The second place: an exact copy of the set in notifications.ts,
// because feed.ts does not export its permissions. Mirror every fix in both,
// and move it to feed.ts at a third place.
const needFullDiskAccess = new Set(
  feed()
    .flatMap((line) => (line.type === 'permissions' ? line.permissions : []))
    .filter(({ permission }) => permission === 'full-disk-access')
    .flatMap((status) => status.connectors),
);

// Calendar loaded all but its attachments.
const withoutGoogle = on('calendar', {
  kind: 'partial',
  loaded,
  failingSince: lastSync,
  endedAt: lastSync,
  cause: {
    kind: 'no-google-sign-in',
    error:
      'icsAttachments: Google asks for your consent, which the background watch cannot show. Run sync --connector calendar in a terminal to sign in.',
  },
});

export const states: Readonly<Record<string, State>> = {
  'first-launch': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: names.map((name) => off(name, { kind: 'nothing' })),
        backgroundSync: { kind: 'off' },
        // No connector is on, so they are no need yet.
        missing: ['full-disk-access', 'contacts', 'calendars', 'reminders'],
        google: { kind: 'not-needed', connectors: ['calendar'] },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'heading', name: 'Welcome' },
  },
  'all-good': {
    route: '/',
    feed: { kind: 'follows', lines: feed() },
    answers: {},
    press: [],
    shows: { role: 'heading', name: 'All good' },
  },
  // A connector for each way to fail.
  'needs-you': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          failed('arc', { kind: 'no-data' }),
          // The permission was granted since.
          failed('contacts', { kind: 'no-access', permission: 'contacts' }),
          failed('opensooq', {
            kind: 'site-unreachable',
            site: 'opensooq.com',
            error: 'getaddrinfo ENOTFOUND opensooq.com',
          }),
          on('reminders', {
            kind: 'failed',
            loaded,
            failingSince: lastSync,
            cause: {
              kind: 'not-connected',
              error: 'The EventKit helper did not start.',
            },
          }),
          // It is tried again.
          on('slack', {
            kind: 'syncing',
            before: failure({
              kind: 'every-stream',
              error: 'database is locked (SQLITE_BUSY)',
            }),
            progress: { kind: 'unreported' },
          }),
          on('mail', {
            kind: 'partial',
            loaded,
            failingSince: lastSync,
            endedAt: lastSync,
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
    answers: {},
    press: [],
    shows: { role: 'heading', name: '6 things need you' },
  },
  'no-full-disk-access': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          ...names
            .filter((name) => needFullDiskAccess.has(name))
            .map((name) =>
              failed(name, {
                kind: 'no-access',
                permission: 'full-disk-access',
              }),
            ),
        ),
        missing: ['full-disk-access'],
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'heading', name: '1 thing needs you' },
  },
  // Two permissions are one need.
  'needs-permissions': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          failed('calendar', { kind: 'no-access', permission: 'calendars' }),
          failed('contacts', { kind: 'no-access', permission: 'contacts' }),
        ),
        missing: ['contacts', 'calendars'],
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'heading', name: '1 thing needs you' },
  },
  'needs-setup': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          failed('contacts', { kind: 'no-access', permission: 'contacts' }),
          on('instagram', { kind: 'synced', loaded }),
        ),
        missing: ['contacts'],
        google: { kind: 'no-client', connectors: ['calendar'] },
        instagram: { kind: 'signed-out', connectors: ['instagram'] },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'heading', name: '3 things need you' },
  },
  // What Calendar lacks is not one more need.
  'needs-google-sign-in': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(withoutGoogle),
        google: { kind: 'expired', connectors: ['calendar'] },
      }),
    },
    answers: { 'google sign-in': { kind: 'hangs' } },
    press: [],
    shows: { role: 'heading', name: '1 thing needs you' },
  },
  // The user signed in since, so nothing needs him, but Calendar still lacks its
  // attachments until its next sync.
  'waits-for-next-sync': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({ connectors: connectors(withoutGoogle) }),
    },
    answers: {},
    press: [],
    shows: { role: 'heading', name: 'connectors on' },
  },
  // The user chose a model that is not on this Mac any more, and there is
  // another one.
  'needs-speech-model': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        voiceNotes: {
          kind: 'chosen-missing',
          connectors: ['messages', 'whatsapp'],
          chosen: 'Hex:parakeet-unified-en-0.6b',
          models: [
            {
              id: 'Hex:whisper-large-v3-turbo',
              title: 'Whisper Large v3 Turbo',
              source: 'Hex',
            },
          ],
        },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'heading', name: '1 thing needs you' },
  },
  loading: {
    route: '/',
    feed: { kind: 'hangs' },
    answers: {},
    press: [],
    shows: { role: 'status', name: 'Loading' },
  },
};

// Why the pass of a connector failed.
type PassCause = Exclude<FailureCause, { kind: 'not-connected' }>;

function failed(connector: Parameters<typeof on>[0], cause: PassCause) {
  return on(connector, failure(cause));
}

function failure(cause: PassCause): SettledState {
  return {
    kind: 'failed',
    loaded,
    failingSince: lastSync,
    endedAt: lastSync,
    cause,
  };
}
