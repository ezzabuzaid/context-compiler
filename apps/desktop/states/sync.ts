import type { Loaded, SettledState } from '../src/contract/connectors.ts';
import type { SyncOutcome } from '../src/contract/desktop.ts';
import { connectors, dayBefore, now, on } from './connectors.ts';
import { feed } from './feed.ts';
import type { CommandAnswer, State } from './state.ts';

const unreachable = 'connect ECONNREFUSED 127.0.0.1:5432';

const noSpace =
  "ENOSPC: no space left on device, open '/Users/me/Library/Application Support/context-compiler/imports/notes/attachments.sqlite'";

// An error that comes before the pass, so the state stays as it was.
const noClaim =
  'The database at "/Users/me/Library/Application Support/context-compiler/notes.0f3a9c1be4d27786.owner.lock" cannot be opened: the file is missing, or this process has no access to it.';

const loaded: Loaded = {
  lastSuccessAt: dayBefore,
  currency: { kind: 'live' },
};

const synced: SettledState = {
  kind: 'synced',
  loaded,
};

const failed: SettledState = {
  kind: 'failed',
  loaded,
  failingSince: dayBefore,
  endedAt: now,
  cause: { kind: 'every-stream', error: unreachable },
};

const whatsAppSynced = on('whatsapp', {
  kind: 'synced',
  loaded: { lastSuccessAt: now, currency: { kind: 'live' } },
});

const mailSyncing = on('mail', {
  kind: 'syncing',
  before: synced,
  progress: {
    kind: 'phases',
    done: ['Messages'],
    now: 'Attachments',
    later: ['Text in attachments'],
  },
});

// The other streams of a connector that has dozens.
function steps(first: number, last: number): readonly string[] {
  return Array.from(
    { length: last - first + 1 },
    (_, index) => `Stream ${first + index}`,
  );
}

// The feed shows the end of the sync from the start, so the page does not
// change again after the answer.
function outcomes(...lines: readonly SyncOutcome[]): CommandAnswer {
  return { kind: 'prints', lines, then: [] };
}

// Background sync runs in the usual feed, so the CLI leaves the connectors to
// it, and the app refuses.
const watched: CommandAnswer = {
  kind: 'prints',
  lines: [{ connector: 'notes', status: 'watched' }],
  then: [],
};

const decides =
  'Background sync is running, so it decides when to sync. Turn it off to sync now.';

export const states: Readonly<Record<string, State>> = {
  syncing: {
    route: '/connectors/mail',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('mail', {
            kind: 'syncing',
            before: synced,
            progress: { kind: 'unreported' },
          }),
        ),
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'status', name: 'Syncing…' },
  },
  'syncing-phases': {
    route: '/connectors/mail',
    feed: {
      kind: 'follows',
      lines: feed({ connectors: connectors(mailSyncing) }),
    },
    answers: {},
    press: [],
    shows: { role: 'list', name: 'Sync progress' },
  },
  'syncing-many-phases': {
    route: '/connectors/mail',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('mail', {
            kind: 'syncing',
            before: synced,
            progress: {
              kind: 'phases',
              done: ['Accounts', 'Mailboxes', ...steps(1, 9)],
              now: 'Brand indicator evidence',
              later: ['Conversation summaries', ...steps(10, 38)],
            },
          }),
        ),
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'list', name: '12 of 42' },
  },
  'sync-all-running': {
    route: '/connectors/messages',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          mailSyncing,
          on('calendar', {
            kind: 'syncing',
            before: synced,
            progress: { kind: 'unreported' },
          }),
          on('messages', {
            kind: 'syncing',
            before: synced,
            progress: {
              kind: 'phases',
              done: ['Messages', 'Attachments'],
              now: 'Voice notes',
              later: [],
            },
          }),
        ),
      }),
    },
    answers: { sync: { kind: 'hangs' } },
    press: ['Sync All'],
    shows: { role: 'status', name: 'Syncing 3 of 21…' },
  },
  'sync-new-data': {
    route: '/connectors/whatsapp',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(whatsAppSynced),
      }),
    },
    answers: {
      'sync --connector whatsapp': outcomes({
        connector: 'whatsapp',
        kind: 'loaded',
        rows: 1365,
        endedAt: now,
      }),
    },
    press: ['Sync'],
    shows: { role: 'status', name: '1,365 rows' },
  },
  'sync-loaded-with-unknown-end': {
    route: '/connectors/whatsapp',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(whatsAppSynced),
      }),
    },
    answers: {
      'sync --connector whatsapp': outcomes({
        connector: 'whatsapp',
        kind: 'loaded',
        rows: 1365,
        end: 'unknown',
      }),
    },
    press: ['Sync'],
    shows: { role: 'status', name: '1,365 rows' },
  },
  'sync-partly-loaded': {
    route: '/connectors/whatsapp',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('whatsapp', {
            kind: 'partial',
            loaded,
            failingSince: now,
            endedAt: now,
            cause: {
              kind: 'streams',
              of: 9,
              failed: [
                {
                  stream: 'calls',
                  state: 'failed',
                  error: 'The database is locked.',
                },
              ],
            },
          }),
        ),
      }),
    },
    answers: {
      'sync --connector whatsapp': outcomes({
        connector: 'whatsapp',
        kind: 'partial',
        rows: 12,
        endedAt: now,
        error: 'calls: The database is locked.',
      }),
    },
    press: ['Sync'],
    shows: { role: 'status', name: 'Partly synced' },
  },
  'sync-same-error': {
    route: '/connectors/notes',
    feed: {
      kind: 'follows',
      lines: feed({ connectors: connectors(on('notes', failed)) }),
    },
    answers: {
      'sync --connector notes': outcomes({
        connector: 'notes',
        kind: 'failed',
        error: unreachable,
        sameAsBefore: true,
        endedAt: now,
      }),
    },
    press: ['Sync'],
    shows: { role: 'status', name: 'Same error as the last sync' },
  },
  'sync-failed': {
    route: '/connectors/notes',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('notes', {
            ...failed,
            failingSince: now,
            cause: { kind: 'every-stream', error: noSpace },
          }),
        ),
      }),
    },
    answers: {
      'sync --connector notes': outcomes({
        connector: 'notes',
        kind: 'failed',
        error: noSpace,
        sameAsBefore: false,
        endedAt: now,
      }),
    },
    press: ['Sync'],
    shows: { role: 'status', name: 'Sync failed' },
  },
  'sync-stopped': {
    route: '/connectors/notes',
    feed: {
      kind: 'follows',
      lines: feed({ connectors: connectors(on('notes', synced)) }),
    },
    answers: {
      'sync --connector notes': outcomes({
        connector: 'notes',
        kind: 'stopped',
        why: 'interrupted',
      }),
    },
    press: ['Sync'],
    shows: { role: 'status', name: 'Sync stopped' },
  },
  'sync-superseded': {
    route: '/connectors/notes',
    feed: {
      kind: 'follows',
      lines: feed({ connectors: connectors(on('notes', synced)) }),
    },
    answers: {
      'sync --connector notes': outcomes({
        connector: 'notes',
        kind: 'stopped',
        why: 'superseded',
        error:
          'notes: Checkpoint notes/notes/0 was claimed or reset after epoch 3, so this claim cannot commit',
        endedAt: now,
      }),
    },
    press: ['Sync'],
    shows: { role: 'status', name: 'Another sync took over' },
  },
  'sync-failed-before-its-pass': {
    route: '/connectors/notes',
    feed: {
      kind: 'follows',
      lines: feed({ connectors: connectors(on('notes', synced)) }),
    },
    answers: {
      'sync --connector notes': outcomes({
        connector: 'notes',
        kind: 'failed',
        error: noClaim,
        sameAsBefore: false,
      }),
    },
    press: ['Sync'],
    shows: { role: 'status', name: noClaim },
  },
  'sync-refused': {
    route: '/connectors/notes',
    feed: { kind: 'follows', lines: feed() },
    answers: { 'sync --connector notes': watched },
    press: ['Sync'],
    shows: { role: 'alert', name: decides },
  },
  'sync-all-refused': {
    route: '/',
    feed: { kind: 'follows', lines: feed() },
    answers: { sync: watched },
    press: ['Sync All'],
    shows: { role: 'alert', name: decides },
  },
  'sync-refused-try-again': {
    route: '/connectors/notes',
    feed: {
      kind: 'follows',
      lines: feed({ connectors: connectors(on('notes', failed)) }),
    },
    answers: {
      'sync --connector notes': {
        kind: 'refuses',
        message: 'The settings are locked by another program.',
      },
    },
    press: ['Try Again'],
    shows: {
      role: 'alert',
      name: 'The settings are locked by another program.',
    },
  },
  'last-sync-failed': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(on('mail', failed), on('notes', failed)),
      }),
    },
    answers: {
      sync: outcomes(
        {
          connector: 'mail',
          kind: 'failed',
          error: unreachable,
          sameAsBefore: true,
          endedAt: now,
        },
        { connector: 'messages', kind: 'loaded', rows: 12, endedAt: now },
        {
          connector: 'notes',
          kind: 'failed',
          error: unreachable,
          sameAsBefore: true,
          endedAt: now,
        },
      ),
    },
    press: ['Sync All'],
    shows: { role: 'status', name: '2 failed in the last sync' },
  },
};
