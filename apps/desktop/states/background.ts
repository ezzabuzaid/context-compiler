import { dayBefore } from './connectors.ts';
import { feed } from './feed.ts';
import type { State } from './state.ts';

const log = '/tmp/context-compiler/watch.log';

export const states: Readonly<Record<string, State>> = {
  'background-off': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({ backgroundSync: { kind: 'off' } }),
    },
    answers: {},
    press: [],
    shows: { role: 'button', name: 'Turn On' },
  },
  'background-crashing': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        backgroundSync: {
          kind: 'crashing',
          since: dayBefore,
          lastExit: { kind: 'code', code: 1 },
          log,
        },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'button', name: 'Show Log' },
  },
  'background-ended-by-signal': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        backgroundSync: {
          kind: 'crashing',
          since: dayBefore,
          lastExit: { kind: 'signal', signal: 11 },
          log,
        },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'button', name: 'Show Log' },
  },
  'background-ended-by-macos': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        backgroundSync: {
          kind: 'crashing',
          since: dayBefore,
          lastExit: {
            kind: 'system',
            reason: 'JETSAM_REASON_MEMORY_PERPROCESSLIMIT',
          },
          log,
        },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'button', name: 'Show Log' },
  },
  'background-starting': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({
        backgroundSync: {
          kind: 'starting',
          lastExit: { kind: 'unknown' },
          log,
        },
      }),
    },
    answers: {},
    press: [],
    shows: { role: 'button', name: 'Show Log' },
  },
  'background-turning-on': {
    route: '/',
    feed: {
      kind: 'follows',
      lines: feed({ backgroundSync: { kind: 'off' } }),
    },
    answers: { 'sync watch start': { kind: 'hangs' } },
    press: ['Turn On'],
    shows: { role: 'status', name: 'Starting…' },
  },
  'background-restarting': {
    route: '/',
    feed: { kind: 'follows', lines: feed() },
    answers: { 'sync watch restart': { kind: 'hangs' } },
    press: ['Restart'],
    shows: { role: 'status', name: 'Restarting…' },
  },
  'background-turning-off': {
    route: '/',
    feed: { kind: 'follows', lines: feed() },
    answers: { 'sync watch stop': { kind: 'hangs' } },
    press: ['Background sync'],
    shows: { role: 'status', name: 'Stopping…' },
  },
  'background-refused': {
    route: '/connectors/mail',
    feed: { kind: 'follows', lines: feed() },
    answers: {
      'sync watch stop': {
        kind: 'refuses',
        message:
          'launchctl bootout gui/501/com.context-compiler.watch failed: Operation not permitted',
      },
    },
    press: ['Background sync'],
    shows: { role: 'alert', name: 'Operation not permitted' },
  },
  'turning-on': {
    route: '/connectors/opensooq',
    feed: { kind: 'follows', lines: feed() },
    answers: { 'enable opensooq': { kind: 'hangs' } },
    press: ['Sync OpenSooq'],
    shows: { role: 'status', name: 'Turning on…' },
  },
  'turning-on-refused': {
    route: '/connectors/opensooq',
    feed: { kind: 'follows', lines: feed() },
    answers: {
      'enable opensooq': {
        kind: 'refuses',
        message:
          "ENOSPC: no space left on device, open '/Users/me/Library/Application Support/context-compiler/settings.sqlite'",
      },
    },
    press: ['Sync OpenSooq'],
    shows: { role: 'alert', name: 'no space left on device' },
  },
};
