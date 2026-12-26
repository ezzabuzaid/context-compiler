import { isDeepStrictEqual } from 'node:util';

import { Cond, ErrGroup } from '@zukhruf/async';

import type { Hints } from '@workspace/settings';

import type { Fact } from './facts/fact.ts';
import type {
  Configured,
  ConnectorStatus,
  KnownConnector,
  Status,
} from './lines/connectors.ts';
import type { Reread, StatusLine } from './lines/status-line.ts';

// What the reader of the lines holds of the connectors.
type Held =
  | {
      readonly warehouse: 'reachable';
      readonly connectors: Map<string, ConnectorStatus>;
    }
  | {
      readonly warehouse: 'unreachable';
      readonly connectors: ReadonlyMap<string, KnownConnector>;
    };

// Told that a part was read, by a read that started after the part was marked.
type Told = () => void;

// connectors: those to read again; undefined: every one.
type Mark = {
  readonly connectors: readonly string[] | undefined;
  readonly told: Told;
};

// What waits for its one reader, each once.
class Pending<T> {
  readonly #waiting = new Set<T>();
  readonly #added = new Cond();

  add(item: T): void {
    this.#waiting.add(item);
    this.#added.broadcast();
  }

  // Everything that waits, in the order it came, once something does. Rejects
  // with signal's reason when nothing waits and it aborts.
  async take(signal: AbortSignal): Promise<ReadonlySet<T>> {
    while (this.#waiting.size === 0) await this.#added.wait({ signal });
    const taken = new Set(this.#waiting);
    this.#waiting.clear();
    return taken;
  }
}

// The status, then each change of it, until signal aborts: a level-triggered
// list-then-watch, as a Kubernetes informer runs it. A hint only marks a part
// for a read, so hints that come while one read runs cost one more read, and a
// lost or doubled hint makes no line false. When it may have missed one, it
// reads every part again. It listens before the first read, as Postgres asks
// of a LISTEN: the other order loses a change between the two. It gives no
// position to resume from, since a new feed starts with the whole status. The
// hints come through settings.sqlite and not through a LISTEN on the
// warehouse, because every process that changes a status runs on this Mac, the
// settings are not in the warehouse, and a connection that idles over the
// network needs a timer to learn that it died.
//
// The connectors and each fact are followed side by side, so a slow warehouse
// holds back no fact, and a slow fact no line of another part. Only a bookmark
// waits for all the parts that its hint marked.
export async function* statusLines(
  hints: Hints,
  // Loads each connector named that is not loaded yet, or each enabled one.
  load: (connectors: readonly string[] | undefined) => Promise<void>,
  // The status of every connector, or of those named.
  read: (
    only: readonly string[] | undefined,
    signal: AbortSignal,
  ) => Promise<Status>,
  facts: readonly Fact[],
  signal: AbortSignal,
): AsyncGenerator<StatusLine, never> {
  await hints.listen();
  const lines = new Pending<StatusLine>();
  const connectors = new Pending<Mark>();
  const followed = facts.map((fact) => ({ fact, marks: new Pending<Told>() }));
  const readAgain = async (what: Reread): Promise<void> => {
    const names = named(what);
    const reads = followed
      .filter(
        ({ fact }) =>
          what.kind === 'everything' || fact.hints.includes(what.kind),
      )
      .map(
        ({ marks }) =>
          new Promise<void>((told) => {
            marks.add(told);
          }),
      );
    if (names?.length !== 0)
      reads.push(
        new Promise((told) => {
          connectors.add({ connectors: names, told });
        }),
      );
    await Promise.all(reads);
    lines.add({ type: 'bookmark', read: what });
  };
  hints.on('missed', () => void readAgain({ kind: 'everything' }));
  hints.on('hint', (hint) => void readAgain(hint));
  void readAgain({ kind: 'everything' });
  const left = new AbortController();
  const ended = new AbortController();
  const parts = ErrGroup.run(
    { limit: Infinity, signal: AbortSignal.any([signal, left.signal]) },
    async (group) => {
      await group.go((stop) =>
        followConnectors(connectors, load, read, lines, stop),
      );
      for (const { fact, marks } of followed)
        await group.go((stop) => followFact(fact, marks, lines, stop));
    },
  ).catch((error: unknown) => ended.abort(error));
  try {
    for (;;) yield* await lines.take(ended.signal);
  } finally {
    left.abort();
    await parts;
  }
}

async function followConnectors(
  pending: Pending<Mark>,
  load: Parameters<typeof statusLines>[1],
  read: Parameters<typeof statusLines>[2],
  lines: Pending<StatusLine>,
  signal: AbortSignal,
): Promise<never> {
  const asked = await pending.take(signal);
  const first = await read(undefined, signal);
  let held = hold(first);
  lines.add({ type: 'snapshot', ...first });
  for (const { told } of asked) told();
  for (;;) {
    const marks = await pending.take(signal);
    const names = marked(marks);
    await load(names);
    // What changed while the warehouse was away is not known by name.
    const status = await read(
      held.warehouse === 'reachable' ? names : undefined,
      signal,
    );
    if (status.warehouse === 'unreachable') {
      const next = hold(status);
      if (!isDeepStrictEqual(known(held), known(next)))
        lines.add({ type: 'snapshot', ...status });
      else if (held.warehouse === 'reachable')
        lines.add({
          type: 'warehouse',
          state: 'unreachable',
          error: status.error,
        });
      held = next;
    } else if (held.warehouse === 'unreachable') {
      held = hold(status);
      lines.add({ type: 'snapshot', ...status });
    } else
      for (const connector of status.connectors) {
        if (
          isDeepStrictEqual(held.connectors.get(connector.connector), connector)
        )
          continue;
        held.connectors.set(connector.connector, connector);
        lines.add({ type: 'connector', status: connector });
      }
    for (const { told } of marks) told();
  }
}

async function followFact(
  fact: Fact,
  pending: Pending<Told>,
  lines: Pending<StatusLine>,
  signal: AbortSignal,
): Promise<never> {
  let held: StatusLine | null = null;
  for (;;) {
    const marks = await pending.take(signal);
    const line = await readFact(fact, signal);
    if (line !== null && !isDeepStrictEqual(line, held)) {
      held = line;
      lines.add(line);
    }
    for (const told of marks) told();
  }
}

// A fact that cannot be read is a warning and gives no line, so the other
// parts go on. The next hint of it reads it again.
async function readFact(
  fact: Fact,
  signal: AbortSignal,
): Promise<StatusLine | null> {
  try {
    return await fact.read(signal);
  } catch (error) {
    signal.throwIfAborted();
    process.emitWarning('A part of the status could not be read', {
      type: 'StatusFactWarning',
      code: 'CONTEXT_COMPILER_STATUS_FACT',
      detail: Error.isError(error) ? error.message : String(error),
    });
    return null;
  }
}

// The connectors that the marks ask for, each once; undefined: every one.
function marked(marks: ReadonlySet<Mark>): readonly string[] | undefined {
  const names = new Set<string>();
  for (const { connectors } of marks) {
    if (connectors === undefined) return undefined;
    for (const name of connectors) names.add(name);
  }
  return [...names];
}

// The connectors whose status may have changed; undefined: every one.
function named(what: Reread): readonly string[] | undefined {
  switch (what.kind) {
    case 'everything':
      return undefined;
    case 'settings':
      return what.connectors;
    case 'pass':
    case 'progress':
      return [what.connector];
    case 'background':
    case 'run':
    case 'setup':
    case 'alerts':
      return [];
  }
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
function known({ connectors }: Held): ReadonlyMap<string, KnownConnector> {
  return byName(
    Array.from(
      connectors.values(),
      ({
        connector,
        title,
        group,
        excludes,
        selection,
        scope,
        includeAttachments,
        kind,
      }) => ({
        connector,
        title,
        group,
        excludes,
        selection,
        scope,
        includeAttachments,
        kind,
      }),
    ),
  );
}
