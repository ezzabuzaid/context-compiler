import type { SettledState } from '../src/contract/connectors.ts';
import type { ChoiceList, Narrowing } from '../src/contract/narrowing.ts';
import {
  connectors,
  dayBefore,
  lastSync,
  notNarrowed,
  off,
  on,
} from './connectors.ts';
import { feed } from './feed.ts';
import type { CommandAnswer, State } from './state.ts';

const synced: SettledState = {
  kind: 'synced',
  loaded: { lastSuccessAt: lastSync, currency: { kind: 'live' } },
};

function options(...lists: readonly ChoiceList[]): CommandAnswer {
  return { kind: 'prints', lines: [lists], then: [] };
}

const accounts: ChoiceList = {
  scope: 'accountIds',
  options: [
    { id: 'personal', label: 'Personal · Gmail' },
    { id: 'work', label: 'Work · Exchange' },
    { id: 'icloud', label: 'iCloud' },
  ],
};

const mailboxes: ChoiceList = {
  scope: 'collectionIds',
  options: [
    { id: 'inbox', label: 'Inbox' },
    { id: 'sent', label: 'Sent' },
    { id: 'archive', label: 'Archive' },
    { id: 'junk', label: 'Junk' },
  ],
};

// The page of Mail, up to date, with this narrowing.
function mail(
  narrowing: Partial<Narrowing> = {},
): Pick<State, 'route' | 'feed'> {
  return {
    route: '/connectors/mail',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors({
          ...on('mail', synced),
          narrowing: { ...notNarrowed, ...narrowing },
        }),
      }),
    },
  };
}

const mailOptions = { 'options mail': options(accounts, mailboxes) };

const withoutJunk =
  'setup --connector mail --collection=inbox --collection=sent --collection=archive';

// As many as the owner has. Two chats can have one name, and a name can be in
// any language and long.
const chats: ChoiceList = {
  scope: 'collectionIds',
  options: [
    'Family',
    'مجموعة العائلة',
    'Neighbours of the third building, parking and water deliveries, every first week of the month',
    'Work group',
    ...Array.from({ length: 805 }, (_, index) => `Chat ${index + 5}`),
  ].map((label, index) => ({ id: `${index}@s.whatsapp.net`, label })),
};

const noMessagesAccess: CommandAnswer = {
  kind: 'refuses',
  message:
    'The database at "/Users/me/Library/Messages/chat.db" cannot be opened: the file is missing, or this process has no access to it.',
};

export const states: Readonly<Record<string, State>> = {
  'lists-loading': {
    ...mail(),
    answers: { 'options mail': { kind: 'hangs' } },
    press: [],
    shows: { role: 'status', name: 'Loading accounts' },
  },
  'lists-refused': {
    route: '/connectors/messages',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('messages', {
            kind: 'failed',
            loaded: { lastSuccessAt: dayBefore, currency: { kind: 'live' } },
            failingSince: dayBefore,
            endedAt: lastSync,
            cause: { kind: 'no-access', permission: 'full-disk-access' },
          }),
        ),
        missing: ['full-disk-access'],
      }),
    },
    answers: { 'options messages': noMessagesAccess },
    press: [],
    shows: { role: 'status', name: 'Cannot list chats without access.' },
  },
  // It was set up before, so its page still reads its lists.
  'lists-refused-off': {
    route: '/connectors/messages',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(off('messages', { kind: 'data' })),
        missing: ['full-disk-access'],
      }),
    },
    answers: { 'options messages': noMessagesAccess },
    press: [],
    shows: { role: 'status', name: 'Cannot list chats without access.' },
  },
  // Its last pass had access, so the page can say only what the CLI says.
  'lists-unreadable': {
    ...mail(),
    answers: {
      'options mail': {
        kind: 'refuses',
        message:
          'The database at "/Users/me/Library/Mail/V10/MailData/Envelope Index" is locked.',
      },
    },
    press: [],
    shows: { role: 'alert', name: 'is locked' },
  },
  'lists-empty': {
    route: '/connectors/teams',
    feed: { kind: 'follows', lines: feed() },
    answers: {
      'options teams': options(
        { scope: 'accountIds', options: [] },
        { scope: 'collectionIds', options: [] },
      ),
    },
    press: [],
    shows: { role: 'heading', name: 'Conversations' },
  },
  // One saved account is no longer in the app, so its id is its name.
  narrowed: {
    ...mail({
      accountIds: ['personal', '5F1C7D0E-8A54-4B0B-9C55-1E0F6A2D7B11'],
      collectionIds: ['inbox', 'sent'],
      since: '2026-01-01',
      attachments: false,
    }),
    answers: {
      'options mail': options(
        {
          ...accounts,
          options: [
            ...accounts.options,
            {
              id: '5F1C7D0E-8A54-4B0B-9C55-1E0F6A2D7B11',
              label: '5F1C7D0E-8A54-4B0B-9C55-1E0F6A2D7B11',
            },
          ],
        },
        mailboxes,
      ),
    },
    press: ['Sent'],
    shows: { role: 'button', name: 'Apply' },
  },
  'replaces-import': {
    ...mail(),
    answers: mailOptions,
    press: ['Junk', 'Apply'],
    shows: { role: 'heading', name: 'Replace Mail’s import?' },
  },
  'selection-refused': {
    ...mail(),
    answers: {
      ...mailOptions,
      [withoutJunk]: {
        kind: 'refuses',
        message: 'Mail has no mailbox with the id archive.',
      },
    },
    press: ['Junk', 'Apply', 'Replace'],
    shows: { role: 'alert', name: 'The selection was not saved' },
  },
  'last-box-refused': {
    ...mail({ collectionIds: ['inbox'] }),
    answers: mailOptions,
    press: ['Inbox'],
    shows: { role: 'alert', name: 'Keep at least one of the mailboxes' },
  },
  'importing-again': {
    ...mail(),
    answers: {
      ...mailOptions,
      [withoutJunk]: {
        kind: 'prints',
        lines: [],
        then: [
          {
            type: 'connector',
            status: {
              ...on('mail', {
                kind: 'syncing',
                before: { kind: 'waiting', for: 'new-selection' },
                progress: { kind: 'unreported' },
              }),
              narrowing: {
                ...notNarrowed,
                collectionIds: ['inbox', 'sent', 'archive'],
              },
            },
          },
        ],
      },
      'sync --connector mail': { kind: 'hangs' },
    },
    press: ['Junk', 'Apply', 'Replace'],
    shows: { role: 'status', name: 'Importing again with the new selection' },
  },
  'many-choices': {
    route: '/connectors/whatsapp',
    feed: { kind: 'follows', lines: feed() },
    answers: { 'options whatsapp': options(chats) },
    press: [],
    shows: { role: 'button', name: 'Select All' },
  },
};
