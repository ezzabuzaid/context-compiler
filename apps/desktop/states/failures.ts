import { lastSync, on } from './connectors.ts';
import { feed } from './feed.ts';
import type { State } from './state.ts';

export const states: Readonly<Record<string, State>> = {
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
            cause: {
              kind: 'streams',
              of: 3,
              failed: [
                { stream: 'attachments', error: 'The mailbox is locked.' },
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
            ...on('notes', { kind: 'waiting' }),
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
