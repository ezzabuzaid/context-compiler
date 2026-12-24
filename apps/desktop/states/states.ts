import type { ConnectorStatus } from '../src/desktop-api.ts';
import type { StatusLine } from '../src/main/cli.ts';

// A named state of the page is what the CLI does when the app follows the
// status. follows prints its connectors and then its changes, and fails prints
// its connectors before it ends. misprints is the one kind whose JSON the types
// do not hold to the contract, because the app's schema must refuse it.
type State =
  | {
      readonly kind: 'follows';
      readonly connectors: readonly ConnectorStatus[];
      readonly changes: readonly Exclude<StatusLine, { type: 'snapshot' }>[];
    }
  | { readonly kind: 'misprints'; readonly json: unknown }
  | {
      readonly kind: 'fails';
      readonly connectors: readonly ConnectorStatus[];
      readonly stderr: string;
      readonly exitCode: number;
    }
  | { readonly kind: 'hangs' };

// The time at which the states' instants make sense. A test sets the page's
// clock to it.
export const now = '2026-12-22T12:00:00.000Z';
const lastSync = '2026-12-22T10:00:00.000Z';
const dayBefore = '2026-12-21T10:00:00.000Z';

const notSelected = (connector: string, title: string) =>
  ({ connector, title, enabled: false }) as const;

const synced = (connector: string, title: string) =>
  ({
    connector,
    title,
    enabled: true,
    selection: 'everything',
    state: 'succeeded',
    completedAt: lastSync,
    lastSuccessAt: lastSync,
    currentAsOf: lastSync,
    error: null,
    streams: [],
  }) as const;

const accounts = notSelected('accounts', 'Accounts');
const messages = notSelected('messages', 'Messages');
const allGood = [
  accounts,
  synced('calendar', 'Calendar'),
  synced('mail', 'Mail'),
  messages,
  synced('notes', 'Notes'),
] as const;

export const states: ReadonlyMap<string, State> = new Map<string, State>([
  [
    'new-store',
    {
      kind: 'follows',
      connectors: [
        accounts,
        notSelected('calendar', 'Calendar'),
        notSelected('mail', 'Mail'),
        messages,
        notSelected('notes', 'Notes'),
      ],
      changes: [],
    },
  ],
  [
    'all-good',
    {
      kind: 'follows',
      connectors: allGood,
      changes: [],
    },
  ],
  [
    'last-sync-failed',
    {
      kind: 'follows',
      connectors: [
        accounts,
        synced('calendar', 'Calendar'),
        {
          ...synced('mail', 'Mail'),
          state: 'failed',
          lastSuccessAt: dayBefore,
          currentAsOf: dayBefore,
          error: 'connect ECONNREFUSED 127.0.0.1:5432',
        },
        messages,
        synced('notes', 'Notes'),
      ],
      changes: [],
    },
  ],
  [
    'syncing',
    {
      kind: 'follows',
      connectors: [
        accounts,
        synced('calendar', 'Calendar'),
        {
          ...synced('mail', 'Mail'),
          state: 'running',
          completedAt: null,
          lastSuccessAt: dayBefore,
          currentAsOf: dayBefore,
        },
        messages,
        synced('notes', 'Notes'),
      ],
      changes: [],
    },
  ],
  [
    'never-synced',
    {
      kind: 'follows',
      connectors: [
        accounts,
        synced('calendar', 'Calendar'),
        {
          ...synced('mail', 'Mail'),
          state: 'never',
          completedAt: null,
          lastSuccessAt: null,
          currentAsOf: null,
        },
        messages,
        synced('notes', 'Notes'),
      ],
      changes: [],
    },
  ],
  [
    'warehouse-down',
    {
      kind: 'follows',
      connectors: allGood,
      changes: [
        {
          type: 'warehouse',
          state: 'unreachable',
          error: 'connect ECONNREFUSED 127.0.0.1:5432',
        },
      ],
    },
  ],
  [
    'status-changes',
    {
      kind: 'follows',
      connectors: allGood,
      changes: [
        {
          type: 'connector',
          status: {
            ...synced('mail', 'Mail'),
            state: 'partial',
            error: 'attachments: The mailbox is locked.',
          },
        },
      ],
    },
  ],
  [
    'feed-ends',
    {
      kind: 'fails',
      connectors: allGood,
      stderr: 'error: The settings are locked by another program.\n',
      exitCode: 1,
    },
  ],
  ['loading', { kind: 'hangs' }],
  [
    'wrong-shape',
    {
      kind: 'misprints',
      json: {
        type: 'snapshot',
        warehouse: 'reachable',
        connectors: [{ ...synced('notes', 'Notes'), state: 'sucess' }],
      },
    },
  ],
]);

export function stateNamed(name: string): State {
  const state = states.get(name);
  if (state === undefined)
    throw new Error(
      `No state is named ${JSON.stringify(name)}. The states are ${[...states.keys()].join(', ')}.`,
    );
  return state;
}
