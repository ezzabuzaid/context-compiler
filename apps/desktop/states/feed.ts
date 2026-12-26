import type { Alerts } from '../src/contract/alerts.ts';
import type { BackgroundSync } from '../src/contract/background-sync.ts';
import type { Connector, Permission } from '../src/contract/connectors.ts';
import type { StatusLine } from '../src/contract/feed.ts';
import type {
  GoogleAccount,
  InstagramSignIn,
  VoiceNotes,
} from '../src/contract/setup.ts';
import { connectors, dayBefore } from './connectors.ts';

type Parts = {
  readonly connectors: readonly Connector[];
  readonly backgroundSync: BackgroundSync;
  // The permissions that macOS did not grant.
  readonly missing: readonly Permission[];
  readonly voiceNotes: VoiceNotes;
  readonly google: GoogleAccount;
  readonly instagram: InstagramSignIn;
  readonly alerts: Alerts;
};

// Nothing waits for the user.
const usual: Parts = {
  connectors: connectors(),
  backgroundSync: { kind: 'running', since: dayBefore },
  missing: [],
  voiceNotes: {
    kind: 'on',
    connectors: ['messages', 'whatsapp'],
    chosen: {
      id: 'Hugging Face:handy-computer/cohere-transcribe-arabic-07-2026-gguf:Q8_0',
      title: 'Cohere Transcribe Arabic',
      source: 'Hugging Face',
    },
    others: [
      {
        id: 'Hex:parakeet-unified-en-0.6b',
        title: 'Parakeet Unified English 0.6B',
        source: 'Hex',
      },
      {
        id: 'Hex:whisper-large-v3-turbo',
        title: 'Whisper Large v3 Turbo',
        source: 'Hex',
      },
    ],
  },
  google: { kind: 'signed-in', connectors: ['calendar'] },
  instagram: { kind: 'not-needed', connectors: ['instagram'] },
  alerts: { notifyAfter: '6h', lasting: [] },
};

const permissions = [
  {
    permission: 'full-disk-access',
    pane: 'Privacy_AllFiles',
    connectors: [
      'arc',
      'books',
      'call-history',
      'chrome',
      'clock',
      'dia',
      'edge',
      'mail',
      'messages',
      'notes',
      'notification-center',
      'safari',
      'slack',
      'teams',
      'wallet',
      'whatsapp',
    ],
  },
  {
    permission: 'contacts',
    pane: 'Privacy_Contacts',
    connectors: ['contacts'],
  },
  {
    permission: 'calendars',
    pane: 'Privacy_Calendars',
    connectors: ['calendar'],
  },
  {
    permission: 'reminders',
    pane: 'Privacy_Reminders',
    connectors: ['reminders'],
  },
] as const;

// What the CLI prints when it starts: one line for each part, as usual but for
// the changed ones.
export function feed(changed: Partial<Parts> = {}): readonly StatusLine[] {
  const parts = { ...usual, ...changed };
  return [
    {
      type: 'snapshot',
      warehouse: 'reachable',
      connectors: parts.connectors,
    },
    { type: 'background-sync', job: parts.backgroundSync },
    {
      type: 'permissions',
      permissions: permissions.map(({ permission, pane, connectors }) => ({
        permission,
        granted: !parts.missing.includes(permission),
        settings: `x-apple.systempreferences:com.apple.preference.security?${pane}`,
        connectors,
      })),
    },
    { type: 'voice-notes', voiceNotes: parts.voiceNotes },
    { type: 'google', google: parts.google },
    { type: 'instagram', instagram: parts.instagram },
    { type: 'alerts', alerts: parts.alerts },
  ];
}
