import { connectors, dayBefore, lastSync, off, on } from './connectors.ts';
import { feed } from './feed.ts';
import type { State } from './state.ts';

export const states: Readonly<Record<string, State>> = {
  'never-synced': {
    route: '/connectors/mail',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('mail', { kind: 'waiting', for: 'first-sync' }),
        ),
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'status', name: 'Waiting for first sync' },
  },
  'off-data-kept': {
    route: '/connectors/instagram',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(off('instagram', { kind: 'data' })),
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'status', name: 'Off' },
  },
  waiting: {
    route: '/connectors/opensooq',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('opensooq', { kind: 'waiting', for: 'first-sync' }),
        ),
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'status', name: 'Waiting for first sync' },
  },
  'up-to-date': {
    route: '/connectors/activity',
    feed: { kind: 'follows', lines: feed() },
    answers: {},
    press: [],
    shows: { role: 'status', name: 'Up to date' },
  },
  'failed-with-older-data': {
    route: '/connectors/activity',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('activity', {
            kind: 'failed',
            loaded: {
              lastSuccessAt: dayBefore,
              currency: { kind: 'as-of', at: '2026-12-20T16:20:00.000Z' },
            },
            failingSince: lastSync,
            endedAt: lastSync,
            cause: { kind: 'every-stream', error: 'timeout' },
          }),
        ),
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'status', name: 'Failed' },
  },
  'failed-while-closed': {
    route: '/connectors/slack',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('slack', {
            kind: 'failed',
            loaded: {
              lastSuccessAt: dayBefore,
              currency: {
                kind: 'closed',
                at: '2026-12-06T16:40:00.000Z',
                app: 'Slack',
                bundle: 'com.tinyspeck.slackmacgap',
              },
            },
            failingSince: lastSync,
            endedAt: lastSync,
            cause: { kind: 'every-stream', error: 'timeout' },
          }),
        ),
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'status', name: 'Slack is closed · Data from' },
  },
  // Its first sync loaded all but one stream.
  'partly-loaded-first': {
    route: '/connectors/mail',
    feed: {
      kind: 'follows',
      lines: feed({
        connectors: connectors(
          on('mail', {
            kind: 'partial',
            loaded: null,
            failingSince: lastSync,
            endedAt: lastSync,
            cause: {
              kind: 'streams',
              of: 42,
              failed: [
                {
                  stream: 'threadSummaries',
                  state: 'failed',
                  error: 'timeout',
                },
              ],
            },
          }),
        ),
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'alert', name: '1 of 42 streams failed.' },
  },
  'voice-notes-off': {
    route: '/connectors/whatsapp',
    feed: {
      kind: 'follows',
      lines: feed({
        voiceNotes: {
          kind: 'off',
          connectors: ['messages', 'whatsapp'],
          models: [
            {
              id: 'Hex:whisper-large-v3-turbo',
              title: 'Whisper Large v3 Turbo',
              source: 'Hex',
            },
          ],
        },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'list', name: 'Voice notes is off in Setup' },
  },
};
