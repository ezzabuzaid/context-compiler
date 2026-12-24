import { connectors, dayBefore, lastSync, on } from './connectors.ts';
import { feed } from './feed.ts';
import type { State } from './state.ts';

export const states: Readonly<Record<string, State>> = {
  'last-sync-failed': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('mail', {
            kind: 'failed',
            loaded: { lastSuccessAt: dayBefore, currency: { kind: 'live' } },
            failingSince: lastSync,
            cause: {
              kind: 'every-stream',
              error: 'connect ECONNREFUSED 127.0.0.1:5432',
            },
          }),
        ),
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'heading', name: 'Needs you' },
  },
  syncing: {
    route: '/connectors/mail',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('mail', {
            kind: 'syncing',
            before: {
              kind: 'synced',
              loaded: { lastSuccessAt: dayBefore, currency: { kind: 'live' } },
            },
            progress: { kind: 'unreported' },
          }),
        ),
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'status', name: 'Syncing…' },
  },
};
