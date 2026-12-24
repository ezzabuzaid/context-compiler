import { names, off } from './connectors.ts';
import { feed } from './feed.ts';
import type { State } from './state.ts';

export const states: Readonly<Record<string, State>> = {
  'new-store': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: names.map((name) => off(name, { kind: 'nothing' })),
        backgroundSync: { kind: 'off' },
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
  loading: {
    route: '/',
    feed: { kind: 'hangs' },
    answers: {},
    press: [],
    shows: { role: 'status', name: 'Loading' },
  },
};
