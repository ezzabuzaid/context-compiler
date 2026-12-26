import type { Connector, KnownConnector } from './connectors.ts';
import type {
  Feed,
  FeedChange,
  Imports,
  OpenFeed,
  StatusLine,
} from './feed.ts';

// A feed whose CLI process has printed nothing yet.
export const opened: OpenFeed = {
  kind: 'open',
  imports: { kind: 'reading' },
  backgroundSync: { kind: 'reading' },
  permissions: { kind: 'reading' },
  voiceNotes: { kind: 'reading' },
  google: { kind: 'reading' },
  instagram: { kind: 'reading' },
  alerts: { kind: 'reading' },
};

// The feed after a change. The main process and the page both fold with it, so
// they hold the same feed. A line keeps the objects of every part and of every
// connector that it does not name, which is how the page knows that they did
// not change.
export function afterChange(feed: Feed, change: FeedChange): Feed {
  if (change.kind === 'whole') return change.feed;
  return feed.kind === 'open' ? afterLine(feed, change.line) : feed;
}

function afterLine(feed: OpenFeed, line: StatusLine): OpenFeed {
  const { imports } = feed;
  switch (line.type) {
    case 'snapshot':
      return { ...feed, imports: listed(line) };
    // A page that just loaded can get a connector or the loss of the warehouse
    // before the whole feed, which then has them.
    case 'connector':
      if (imports.kind !== 'reachable') return feed;
      return {
        ...feed,
        imports: {
          kind: 'reachable',
          connectors: new Map(imports.connectors).set(
            line.status.connector,
            line.status,
          ),
        },
      };
    case 'warehouse':
      if (imports.kind !== 'reachable') return feed;
      return {
        ...feed,
        imports: {
          kind: 'unreachable',
          error: line.error,
          connectors: byName(Array.from(imports.connectors.values(), known)),
        },
      };
    case 'background-sync':
      return { ...feed, backgroundSync: line.job };
    case 'permissions':
      return { ...feed, permissions: { kind: 'read', all: line.permissions } };
    case 'voice-notes':
      return { ...feed, voiceNotes: line.voiceNotes };
    case 'google':
      return { ...feed, google: line.google };
    case 'instagram':
      return { ...feed, instagram: line.instagram };
    case 'alerts':
      return { ...feed, alerts: { kind: 'read', ...line.alerts } };
    case 'bookmark':
      return feed;
  }
}

function listed(line: Extract<StatusLine, { type: 'snapshot' }>): Imports {
  return line.warehouse === 'reachable'
    ? { kind: 'reachable', connectors: byName(line.connectors) }
    : {
        kind: 'unreachable',
        error: line.error,
        connectors: byName(line.connectors),
      };
}

function known(status: Connector): KnownConnector {
  const { connector, title, group, excludes, narrowable, narrowing, kind } =
    status;
  return { connector, title, group, excludes, narrowable, narrowing, kind };
}

function byName<T extends { readonly connector: string }>(
  connectors: readonly T[],
): ReadonlyMap<string, T> {
  return new Map(
    connectors.map((connector) => [connector.connector, connector]),
  );
}
