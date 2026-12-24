import { isDeepStrictEqual } from 'node:util';

import { Cond } from '@zukhruf/async';

import type { Hint, Hints } from '@workspace/settings';

import type { Configured, ConnectorStatus, Setting, Status } from './status.ts';

// The first line, and again when the warehouse comes back or when the settings
// change while it is away. It replaces everything its reader holds.
type Snapshot = { readonly type: 'snapshot' } & Status;

// A connector comes whole, never as a patch.
type Delta =
  | { readonly type: 'connector'; readonly status: ConnectorStatus }
  | {
      readonly type: 'warehouse';
      readonly state: 'unreachable';
      readonly error: string;
    };

export type StatusLine = Snapshot | Delta;

// What the reader of the lines holds.
type Held =
  | {
      readonly warehouse: 'reachable';
      readonly connectors: Map<string, ConnectorStatus>;
    }
  | {
      readonly warehouse: 'unreachable';
      readonly connectors: ReadonlyMap<string, Setting>;
    };

// Stands for every connector among the names of those to read again.
const every = Symbol('every connector');

// The status, then each change of it, until signal aborts: a level-triggered
// list-then-watch, as a Kubernetes informer runs it. A hint only marks its
// connectors for a read, so hints that come while one read runs cost one more
// read, and a lost or doubled hint makes no line false. When it may have
// missed one, it reads every connector again. It listens before the first
// read, as Postgres asks of a LISTEN: the other order loses a change between
// the two. It gives no position to resume from, since a new feed starts with
// the whole status. The hints come through settings.sqlite and not through a
// LISTEN on the warehouse, because every process that changes a status runs on
// this Mac, the settings are not in the warehouse, and a connection that idles
// over the network needs a timer to learn that it died.
export async function* statusLines(
  hints: Hints,
  // Loads each connector named that is not loaded yet, or each enabled one.
  load: (connectors: readonly string[] | undefined) => Promise<void>,
  // The status of every connector, or of those named.
  read: (only: readonly string[] | undefined) => Promise<Status>,
  signal: AbortSignal,
): AsyncGenerator<StatusLine, never> {
  const changed = new Set<string | typeof every>();
  const hinted = new Cond();
  hints.on('missed', () => {
    changed.add(every);
    hinted.broadcast();
  });
  hints.on('hint', (hint) => {
    for (const name of named(hint)) changed.add(name);
    hinted.broadcast();
  });
  await hints.listen();
  const first = await read(undefined);
  let held = hold(first);
  yield { type: 'snapshot', ...first };
  for (;;) {
    while (changed.size === 0) await hinted.wait({ signal });
    const names = changed.has(every)
      ? undefined
      : [...changed].filter((name) => name !== every);
    changed.clear();
    await load(names);
    // What changed while the warehouse was away is not known by name.
    const status = await read(
      held.warehouse === 'reachable' ? names : undefined,
    );
    if (status.warehouse === 'unreachable') {
      const next = hold(status);
      if (!isDeepStrictEqual(settings(held), settings(next)))
        yield { type: 'snapshot', ...status };
      else if (held.warehouse === 'reachable')
        yield { type: 'warehouse', state: 'unreachable', error: status.error };
      held = next;
    } else if (held.warehouse === 'unreachable') {
      held = hold(status);
      yield { type: 'snapshot', ...status };
    } else
      for (const connector of status.connectors) {
        if (
          isDeepStrictEqual(held.connectors.get(connector.connector), connector)
        )
          continue;
        held.connectors.set(connector.connector, connector);
        yield { type: 'connector', status: connector };
      }
  }
}

function named(hint: Hint): readonly string[] {
  return hint.kind === 'settings' ? hint.connectors : [hint.connector];
}

function hold(status: Status): Held {
  return status.warehouse === 'reachable'
    ? { warehouse: 'reachable', connectors: byName(status.connectors) }
    : { warehouse: 'unreachable', connectors: byName(status.connectors) };
}

function byName<T extends Configured>(connectors: readonly T[]) {
  return new Map(
    connectors.map((connector) => [connector.connector, connector]),
  );
}

// The part of each connector that needs no warehouse.
function settings({ connectors }: Held): ReadonlyMap<string, Setting> {
  return byName(
    Array.from(
      connectors.values(),
      ({
        connector,
        title,
        group,
        enabled,
        selection,
        scope,
        includeAttachments,
      }) => ({
        connector,
        title,
        group,
        enabled,
        selection,
        scope,
        includeAttachments,
      }),
    ),
  );
}
