import type { SyncState } from '../src/contract/connectors.ts';
import { connectors, dayBefore, lastSync, on } from './connectors.ts';
import { feed } from './feed.ts';
import type { State } from './state.ts';

const whatsApp = on(
  'whatsapp',
  closed({
    at: '2026-12-19T17:30:00.000Z',
    app: 'WhatsApp',
    bundle: 'net.whatsapp.WhatsApp',
  }),
);

// None presses Open: main would open the real app on the user's screen.
export const states: Readonly<Record<string, State>> = {
  'app-closed': {
    route: '/connectors/whatsapp',
    feed: {
      kind: 'follows',
      lines: feed({ connectors: connectors(whatsApp) }),
    },
    answers: {},
    press: [],
    shows: { role: 'status', name: 'WhatsApp is closed · Data from' },
  },
  // Activity saves only at times, so it is up to date and not in the list.
  'closed-apps-listed': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('activity', {
            kind: 'synced',
            loaded: {
              lastSuccessAt: lastSync,
              currency: { kind: 'as-of', at: dayBefore },
            },
          }),
          on(
            'chrome',
            closed({
              at: '2026-12-02T08:15:00.000Z',
              app: 'Google Chrome',
              bundle: 'com.google.Chrome',
            }),
          ),
          on(
            'slack',
            closed({
              at: '2026-12-06T16:40:00.000Z',
              app: 'Slack',
              bundle: 'com.tinyspeck.slackmacgap',
            }),
          ),
          whatsApp,
        ),
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'list', name: 'Slack is closed · Data from' },
  },
};

function closed(writer: {
  readonly at: string;
  readonly app: string;
  readonly bundle: string;
}): SyncState {
  return {
    kind: 'synced',
    loaded: {
      lastSuccessAt: lastSync,
      currency: { kind: 'closed', ...writer },
    },
  };
}
