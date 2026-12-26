import type { LastingProblem } from '../src/contract/alerts.ts';
import { connectors, lastSync, names, on } from './connectors.ts';
import { feed } from './feed.ts';
import type { State } from './state.ts';

const since = '2026-12-20T10:00:00.000Z';

const slack: LastingProblem = { kind: 'connector', connector: 'slack', since };
const fullDiskAccess: LastingProblem = {
  kind: 'permission',
  permission: 'full-disk-access',
  since,
};

// As the feed's permissions line names them.
const needFullDiskAccess = new Set(
  feed()
    .flatMap((line) => (line.type === 'permissions' ? line.permissions : []))
    .filter(({ permission }) => permission === 'full-disk-access')
    .flatMap((status) => status.connectors),
);

export const states: Readonly<Record<string, State>> = {
  'alert-raised': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('slack', {
            kind: 'failed',
            loaded: { lastSuccessAt: since, currency: { kind: 'live' } },
            failingSince: since,
            endedAt: lastSync,
            cause: {
              kind: 'every-stream',
              error: 'Slack’s store could not be read.',
            },
          }),
        ),
        alerts: { notifyAfter: '1d', lasting: [slack] },
      }),
    },
    answers: {
      'notify after never': {
        kind: 'prints',
        lines: [],
        then: [
          { type: 'alerts', alerts: { notifyAfter: 'never', lasting: [] } },
        ],
      },
      'notify snooze connector slack': {
        kind: 'prints',
        lines: [],
        then: [{ type: 'alerts', alerts: { notifyAfter: '1d', lasting: [] } }],
      },
    },
    press: [],
    shows: { role: 'heading', name: 'Notifications' },
  },
  'permission-alert': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          ...names
            .filter((name) => needFullDiskAccess.has(name))
            .map((name) =>
              on(name, {
                kind: 'failed',
                loaded: { lastSuccessAt: since, currency: { kind: 'live' } },
                failingSince: since,
                endedAt: lastSync,
                cause: { kind: 'no-access', permission: 'full-disk-access' },
              }),
            ),
        ),
        missing: ['full-disk-access'],
        alerts: { notifyAfter: '6h', lasting: [fullDiskAccess] },
      }),
    },
    answers: {
      'notify snooze permission full-disk-access': {
        kind: 'prints',
        lines: [],
        then: [{ type: 'alerts', alerts: { notifyAfter: '6h', lasting: [] } }],
      },
    },
    press: [],
    shows: { role: 'heading', name: 'Notifications' },
  },
};
