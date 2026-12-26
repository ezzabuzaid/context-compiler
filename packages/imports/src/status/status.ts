import { once } from 'node:events';
import { connect } from 'node:net';

import postgres from 'postgres';

import type { SyncStatus } from '@eltjs/elt';
import { PostgresSyncHistory } from '@eltjs/elt-postgresql';
import type { ClearReason, PassPhases } from '@workspace/settings';

import { inWords } from '../in-words.ts';
import type {
  Configured,
  ConnectorStatus,
  Loaded,
  SettledState,
  Status,
} from '../lines/connectors.ts';
import {
  type Failure,
  type Refusal,
  type SavedCauses,
  explainFailure,
  readStreamFailures,
} from './cause.ts';
import { readCurrencies } from './currency.ts';
import { readFailingSince } from './failing-since.ts';
import { instant } from './instants.ts';
import { readHolding } from './kept.ts';
import { type Passes, readPasses } from './passes.ts';
import { readProgress } from './progress.ts';
import { readStreams } from './streams.ts';

// The seconds one statement of the read may take before postgres.js fails it
// with QUERY_TIMEOUT, which elt reads as a lost connection (elt-postgresql ADR
// 0019): a network path that goes silent would leave it waiting with no end.
// As long as postgres.js gives a connection to open. The whole read of every
// connector took 2.3 to 3.1 s over the tailnet. elt's own limit is 120 s, for
// batches of 16 MiB that this read does not send.
const statementLimit = 30;

// A connector that is on, as the settings know it.
export type Enabled = {
  readonly configured: Configured;
  readonly refusal: Refusal | undefined;
  // What its passes and their streams said that the sync history does not keep.
  readonly causes: SavedCauses;
  // The phases of its newest pass that said them; undefined: none did.
  readonly phases: PassPhases | undefined;
  // From when on its passes say what its import is: a clear took what those
  // before it loaded. '-infinity', with no reason: nothing was cleared;
  // 'infinity': a clear waits.
  readonly begun: { readonly at: string; readonly why: ClearReason | null };
};

// A connector that is off. text: the view over the text of its files; undefined:
// the connector is not loaded.
type Disabled = {
  readonly configured: Configured;
  readonly text: string | undefined;
};

const unrecorded: Passes = {
  running: [],
  ended: null,
  lastSuccessAt: null,
  loadedBefore: false,
};

// The status of every connector, or of those that only names: what the
// settings know of it and what the sync history views of the warehouse at url
// recorded, read in one snapshot. From a warehouse that cannot be reached every
// connector comes as the settings know it. Once signal aborts, the read ends
// and rejects with its reason.
export async function readStatus(
  url: string,
  enabled: readonly Enabled[],
  disabled: readonly Disabled[],
  only: readonly string[] | undefined,
  signal: AbortSignal,
): Promise<Status> {
  await using sql = client(url, signal);
  const wanted = ({ configured }: Enabled | Disabled) =>
    only?.includes(configured.connector) ?? true;
  try {
    return {
      warehouse: 'reachable',
      connectors: await sql.begin(
        'ISOLATION LEVEL REPEATABLE READ READ ONLY',
        (tx) => recorded(tx, enabled.filter(wanted), disabled.filter(wanted)),
      ),
    };
  } catch (error) {
    signal.throwIfAborted();
    // elt tells a connection that failed from any other failure.
    if (new PostgresSyncHistory({ url }).failureType(error) !== 'transient')
      throw error;
    return {
      warehouse: 'unreachable',
      error: inWords(error),
      connectors: [
        ...enabled.map(({ configured }) => ({
          ...configured,
          kind: 'on' as const,
        })),
        ...disabled.map(({ configured }) => ({
          ...configured,
          kind: 'off' as const,
        })),
      ],
    };
  }
}

// When the passes of one connector ended, as the status then says it: of several
// connections that all loaded the first end, as their last success is, else the
// last one, as endedAt of the state is. newest: how the newest pass of each
// connection ended, by the name of the connection. A pass is told also by how
// it ended, since a run with another store can add passes to the same
// connection. Once signal aborts, the read ends and rejects with its reason.
export async function readPassEnd(
  url: string,
  newest: ReadonlyMap<string, SyncStatus>,
  signal: AbortSignal,
): Promise<string> {
  await using sql = client(url, signal);
  try {
    const [first] = await sql<{ readonly at: unknown }[]>`
      SELECT CASE WHEN bool_and(pass.status = 'succeeded') THEN min(ended.at)
        ELSE max(ended.at) END AS at
      FROM unnest(${[...newest.keys()]}::text[],
          ${[...newest.values()]}::text[]) pass(connector, status)
        CROSS JOIN LATERAL (
          SELECT a.completed_at AS at FROM marts.sync_attempts a
          WHERE a.connector = pass.connector AND a.status = pass.status
          ORDER BY a.attempt_id DESC LIMIT 1) ended`;
    return instant(first?.at);
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  }
}

// A client of one connection, which signal closes.
//
// recordedStart in progress.ts has a copy: change both.
export function client(url: string, signal: AbortSignal): postgres.Sql {
  return postgres(url, {
    max: 1,
    query_timeout: statementLimit,
    onnotice: () => {},
    // An end of the client leaves a connection that a silent host does not
    // answer open for 30 seconds, and with it the process; signal closes it.
    async socket(_, host, port) {
      const socket = connect({ host, port, signal });
      await once(socket, 'connect');
      socket.setNoDelay(true);
      // postgres.js types an end whose last bytes are optional, which none of
      // Node's overloads is.
      const end = socket.end.bind(socket);
      return Object.assign(socket, {
        end: (last = new Uint8Array()) => end(last),
      });
    },
  });
}

async function recorded(
  tx: postgres.TransactionSql,
  enabled: readonly Enabled[],
  disabled: readonly Disabled[],
): Promise<readonly ConnectorStatus[]> {
  const begunAt = new Map(
    enabled.map(({ configured, begun: { at } }) => [configured.connector, at]),
  );
  const [passes, streams, currencies, holding] = await Promise.all([
    readPasses(tx, begunAt),
    readStreams(tx, begunAt),
    readCurrencies(tx, [...begunAt.keys()]),
    readHolding(
      tx,
      new Map(
        disabled.map(({ configured, text }) => [configured.connector, text]),
      ),
    ),
  ]);
  const streamFailures = await readStreamFailures(
    tx,
    streams,
    new Map(
      enabled.map(({ configured, causes }) => [configured.connector, causes]),
    ),
    begunAt,
  );
  const read = enabled.map(({ configured, refusal, causes, phases, begun }) => {
    const name = configured.connector;
    const { running, ended, lastSuccessAt, loadedBefore } =
      passes.get(name) ?? unrecorded;
    const currency = currencies.get(name);
    return {
      configured,
      refusal,
      progress: readProgress(running, phases),
      ended,
      waitsFor:
        loadedBefore && begun.why === 'new-selection'
          ? ('new-selection' as const)
          : ('first-sync' as const),
      loaded:
        lastSuccessAt === null || currency === undefined
          ? null
          : { lastSuccessAt, currency },
      failure: explainFailure({
        connector: name,
        refusal,
        causes,
        ended,
        streams: streams.get(name) ?? [],
        failures: streamFailures.get(name),
      }),
    };
  });
  const failing = new Set(
    read
      .filter(
        ({ refusal, failure }) => refusal === undefined && failure !== null,
      )
      .map(({ configured }) => configured.connector),
  );
  const failingSince = await readFailingSince(
    tx,
    new Map(begunAt.entries().filter(([name]) => failing.has(name))),
  );
  return [
    ...read.map((connector) => {
      const { configured, refusal, progress, loaded, failure } = connector;
      const before =
        failure === null
          ? settled(connector)
          : failed(
              failure,
              loaded,
              refusal?.since ?? failingSince.get(configured.connector),
            );
      return {
        ...configured,
        kind: 'on' as const,
        state:
          progress === null
            ? before
            : { kind: 'syncing' as const, before, progress },
      };
    }),
    ...disabled.map(({ configured }) => ({
      ...configured,
      kind: 'off' as const,
      kept: {
        kind: holding.has(configured.connector)
          ? ('data' as const)
          : ('nothing' as const),
      },
    })),
  ];
}

// The state of a connector with no failure. One of its connections can have
// loaded while the passes of another were all stopped: it waits for its first
// complete load.
function settled({
  ended,
  loaded,
  waitsFor,
}: Pick<Passes, 'ended'> & {
  readonly loaded: Loaded | null;
  readonly waitsFor: 'first-sync' | 'new-selection';
}): SettledState {
  return ended === null || loaded === null
    ? { kind: 'waiting', for: waitsFor }
    : { kind: 'synced', loaded };
}

function failed(
  failure: Failure,
  loaded: Loaded | null,
  failingSince: string | undefined,
): SettledState {
  if (failingSince === undefined)
    throw new TypeError('The sync history has a failure that never began');
  return { ...failure, loaded, failingSince };
}
