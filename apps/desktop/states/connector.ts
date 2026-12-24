import { connectors, on } from './connectors.ts';
import { feed } from './feed.ts';
import type { State } from './state.ts';

export const states: Readonly<Record<string, State>> = {
  'never-synced': {
    route: '/connectors/mail',
    feed: {
      kind: 'follows',
      lines: feed({ connectors: connectors(on('mail', { kind: 'waiting' })) }),
    },
    answers: {},
    press: [],
    shows: { role: 'status', name: 'Waiting for first sync' },
  },
};
