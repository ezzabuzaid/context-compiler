import { connectors, notNarrowed, off } from './connectors.ts';
import { feed } from './feed.ts';
import type { CommandAnswer, State } from './state.ts';

// The page of a connector that is off and keeps its rows.
function keeps(
  connector: Parameters<typeof off>[0],
): Pick<State, 'route' | 'feed'> {
  return {
    route: `/connectors/${connector}`,
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(off(connector, { kind: 'data' })),
      }),
    },
  };
}

function rows(connector: string, count: number): CommandAnswer {
  return { kind: 'prints', lines: [{ connector, rows: count }], then: [] };
}

export const states: Readonly<Record<string, State>> = {
  'delete-data': {
    ...keeps('mail'),
    answers: { 'delete mail --data --dry-run': rows('mail', 48_213) },
    press: ['Delete Data…'],
    shows: { role: 'status', name: '48,213 rows' },
  },
  'delete-data-counting': {
    ...keeps('mail'),
    answers: { 'delete mail --data --dry-run': { kind: 'hangs' } },
    press: ['Delete Data…'],
    shows: { role: 'status', name: 'Counting rows…' },
  },
  'delete-data-deleting': {
    ...keeps('call-history'),
    answers: {
      'delete call-history --data --dry-run': rows('call-history', 1_204),
      'delete call-history --data': { kind: 'hangs' },
    },
    press: ['Delete Data…', 'Delete'],
    shows: { role: 'status', name: '1,204 rows' },
  },
  'delete-data-refused': {
    ...keeps('call-history'),
    answers: {
      'delete call-history --data --dry-run': rows('call-history', 1_204),
      'delete call-history --data': {
        kind: 'refuses',
        message: 'connect ECONNREFUSED 127.0.0.1:5432',
      },
    },
    press: ['Delete Data…', 'Delete'],
    shows: { role: 'alert', name: 'ECONNREFUSED' },
  },
  // The dialog hides the page behind it from a screen reader, so the page's
  // status is found only once the dialog closed.
  'data-deleted': {
    ...keeps('mail'),
    answers: {
      'delete mail --data --dry-run': rows('mail', 48_213),
      'delete mail --data': {
        kind: 'prints',
        lines: [{ connector: 'mail', rows: 48_213 }],
        // The selection stays.
        then: [
          {
            type: 'connector',
            status: {
              ...off('mail', { kind: 'nothing' }),
              narrowing: notNarrowed,
            },
          },
        ],
      },
    },
    press: ['Delete Data…', 'Delete'],
    shows: { role: 'status', name: 'Off' },
  },
};
