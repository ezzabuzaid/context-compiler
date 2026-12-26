import { feed } from './feed.ts';
import type { State } from './state.ts';

export const states: Readonly<Record<string, State>> = {
  'search-no-results': {
    route: '/',
    feed: { kind: 'follows', lines: feed() },
    answers: {},
    search: 'garmin',
    press: [],
    shows: { role: 'status', name: 'No results for “garmin”' },
  },
};
