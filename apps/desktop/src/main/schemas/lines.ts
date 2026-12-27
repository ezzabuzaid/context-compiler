import { z } from 'zod';

import type {
  Alerts,
  LastingProblem,
  NotifyLimit,
} from '../../contract/alerts.ts';
import type {
  BackgroundSync,
  LastExit,
} from '../../contract/background-sync.ts';
import type {
  Connector,
  Currency,
  KnownConnector,
  Loaded,
  PartialCause,
  Permission,
  Progress,
  SettledState,
  StreamFailure,
  SyncState,
} from '../../contract/connectors.ts';
import type { Reread, StatusLine } from '../../contract/feed.ts';
import type { Ids, Narrowable, Narrowing } from '../../contract/narrowing.ts';
import type {
  GoogleAccount,
  InstagramSignIn,
  PermissionStatus,
  SpeechModel,
  VoiceNotes,
} from '../../contract/setup.ts';

const instant = z.iso.datetime({ offset: true });

export const permission: z.ZodType<Permission> = z.enum([
  'full-disk-access',
  'contacts',
  'calendars',
  'reminders',
]);

export const narrowingScope = z.enum(['accountIds', 'collectionIds']);

const narrowable: z.ZodType<Narrowable> = z.object({
  lists: z.array(
    z.object({
      scope: narrowingScope,
      title: z.string(),
      none: z.enum(['everything', 'nothing']),
    }),
  ),
  datedBy: z.string().nullable(),
  storesFiles: z.boolean(),
});

const ids: z.ZodType<Ids> = z.tuple([z.string()], z.string());

export const narrowing: z.ZodType<Narrowing> = z.object({
  accountIds: ids.nullable(),
  collectionIds: ids.nullable(),
  since: z.iso.date().nullable(),
  until: z.iso.date().nullable(),
  attachments: z.boolean(),
});

const identity = {
  connector: z.string(),
  title: z.string(),
  group: z.enum(['apple', 'macos', 'apps', 'web', 'own']),
  excludes: z.array(z.string()),
  narrowable,
  narrowing: narrowing.nullable(),
};

const currency: z.ZodType<Currency> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('live') }),
  z.object({ kind: z.literal('as-of'), at: instant }),
  z.object({
    kind: z.literal('closed'),
    at: instant,
    app: z.string(),
    bundle: z.string(),
  }),
]);

const loaded: z.ZodType<Loaded> = z.object({
  lastSuccessAt: instant,
  currency,
});

const streamFailure: z.ZodType<StreamFailure> = z.object({
  stream: z.string(),
  state: z.enum(['failed', 'partial']),
  error: z.string(),
});

// What can fail a pass, and also a start.
const sharedCauses = [
  z.object({ kind: z.literal('no-access'), permission }),
  z.object({ kind: z.literal('no-data') }),
  z.object({
    kind: z.literal('site-unreachable'),
    site: z.string(),
    error: z.string(),
  }),
] as const;

const connectionFailed = z.object({
  kind: z.literal('connection'),
  error: z.string(),
});

const partialCause: z.ZodType<PartialCause> = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('streams'),
    of: z.int(),
    failed: z.tuple([streamFailure], streamFailure),
  }),
  connectionFailed,
  z.object({ kind: z.literal('no-google-sign-in'), error: z.string() }),
]);

const settledState: z.ZodType<SettledState> = z.union([
  z.object({
    kind: z.literal('waiting'),
    for: z.enum(['first-sync', 'new-selection']),
  }),
  z.object({ kind: z.literal('synced'), loaded }),
  z.object({
    kind: z.literal('partial'),
    loaded: loaded.nullable(),
    failingSince: instant,
    endedAt: instant,
    cause: partialCause,
  }),
  z.object({
    kind: z.literal('failed'),
    loaded: loaded.nullable(),
    failingSince: instant,
    endedAt: instant,
    cause: z.discriminatedUnion('kind', [
      ...sharedCauses,
      z.object({ kind: z.literal('every-stream'), error: z.string() }),
      connectionFailed,
    ]),
  }),
  z.object({
    kind: z.literal('failed'),
    loaded: loaded.nullable(),
    failingSince: instant,
    endedAt: z.undefined().optional(),
    cause: z.discriminatedUnion('kind', [
      ...sharedCauses,
      z.object({ kind: z.literal('not-connected'), error: z.string() }),
    ]),
  }),
]);

const progress: z.ZodType<Progress> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('unreported') }),
  z.object({
    kind: z.literal('phases'),
    done: z.array(z.string()),
    now: z.string(),
    later: z.array(z.string()),
  }),
]);

const syncState: z.ZodType<SyncState> = z.union([
  settledState,
  z.object({ kind: z.literal('syncing'), before: settledState, progress }),
]);

const connector: z.ZodType<Connector> = z.discriminatedUnion('kind', [
  z.object({ ...identity, kind: z.literal('on'), state: syncState }),
  z.object({
    ...identity,
    kind: z.literal('off'),
    kept: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('nothing') }),
      z.object({ kind: z.literal('data') }),
    ]),
  }),
]);

const knownConnector: z.ZodType<KnownConnector> = z.object({
  ...identity,
  kind: z.enum(['on', 'off']),
});

const lastExit: z.ZodType<LastExit> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('code'), code: z.int() }),
  z.object({ kind: z.literal('signal'), signal: z.int() }),
  z.object({ kind: z.literal('system'), reason: z.string() }),
  z.object({ kind: z.literal('unknown') }),
]);

const backgroundSync: z.ZodType<BackgroundSync> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('off') }),
  z.object({
    kind: z.literal('starting'),
    lastExit: lastExit.nullable(),
    log: z.string(),
  }),
  z.object({ kind: z.literal('running'), since: instant }),
  z.object({
    kind: z.literal('crashing'),
    since: instant,
    lastExit,
    log: z.string(),
  }),
]);

const permissionStatus: z.ZodType<PermissionStatus> = z.object({
  permission,
  granted: z.boolean(),
  settings: z.string(),
  connectors: z.array(z.string()),
});

const speechModel: z.ZodType<SpeechModel> = z.object({
  id: z.string(),
  title: z.string(),
  source: z.string(),
});

// The connectors that a part of Setup belongs to.
const usedBy = { connectors: z.array(z.string()) };

const voiceNotes: z.ZodType<VoiceNotes> = z.discriminatedUnion('kind', [
  z.object({ ...usedBy, kind: z.literal('no-model') }),
  z.object({
    ...usedBy,
    kind: z.literal('off'),
    models: z.tuple([speechModel], speechModel),
  }),
  z.object({
    ...usedBy,
    kind: z.literal('on'),
    chosen: speechModel,
    others: z.array(speechModel),
  }),
  z.object({
    ...usedBy,
    kind: z.literal('chosen-missing'),
    chosen: z.string(),
    models: z.array(speechModel),
  }),
]);

const google: z.ZodType<GoogleAccount> = z.object({
  ...usedBy,
  kind: z.enum([
    'not-needed',
    'signed-in',
    'no-client',
    'signed-out',
    'expired',
  ]),
});

const instagram: z.ZodType<InstagramSignIn> = z.object({
  ...usedBy,
  kind: z.enum(['not-needed', 'unknown', 'ready', 'signed-out']),
});

export const notifyLimit: z.ZodType<NotifyLimit> = z.enum([
  '1h',
  '6h',
  '1d',
  'never',
]);

const lastingProblem: z.ZodType<LastingProblem> = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('connector'),
    connector: z.string(),
    since: instant,
  }),
  z.object({ kind: z.literal('permission'), permission, since: instant }),
]);

const alerts: z.ZodType<Alerts> = z.object({
  notifyAfter: notifyLimit,
  lasting: z.array(lastingProblem),
});

const reread: z.ZodType<Reread> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('settings'), connectors: z.array(z.string()) }),
  z.object({
    kind: z.enum(['pass', 'progress', 'upstream']),
    connector: z.string(),
  }),
  z.object({
    kind: z.enum(['background', 'run', 'setup', 'alerts', 'everything']),
  }),
]);

// One line of status --watch --json, as apps/cli/README.md describes them.
export const statusLine: z.ZodType<StatusLine> = z.discriminatedUnion('type', [
  z.discriminatedUnion('warehouse', [
    z.object({
      type: z.literal('snapshot'),
      warehouse: z.literal('reachable'),
      connectors: z.array(connector),
    }),
    z.object({
      type: z.literal('snapshot'),
      warehouse: z.literal('unreachable'),
      error: z.string(),
      connectors: z.array(knownConnector),
    }),
  ]),
  z.object({ type: z.literal('connector'), status: connector }),
  z.object({
    type: z.literal('warehouse'),
    state: z.literal('unreachable'),
    error: z.string(),
  }),
  z.object({ type: z.literal('background-sync'), job: backgroundSync }),
  z.object({
    type: z.literal('permissions'),
    permissions: z.array(permissionStatus),
  }),
  z.object({ type: z.literal('voice-notes'), voiceNotes }),
  z.object({ type: z.literal('google'), google }),
  z.object({ type: z.literal('instagram'), instagram }),
  z.object({ type: z.literal('alerts'), alerts }),
  z.object({ type: z.literal('bookmark'), read: reread }),
]);
