import { isDeepStrictEqual } from 'node:util';

import type postgres from 'postgres';
import { z } from 'zod';

import { userConnectors } from '@workspace/connector-manifest/user-connectors';
import { permissions } from '@workspace/connector/connector';
import type { Settings } from '@workspace/settings';

import type {
  FailureCause,
  PartialCause,
  StreamFailure,
} from '../lines/connectors.ts';
import { begunRows } from './begun.ts';
import { instant } from './instants.ts';
import type { Passes } from './passes.ts';
import { streamFailures } from './stream-failures.ts';
import type { StreamOutcome } from './streams.ts';

// Why a connector does not load completely, and when the pass that says so ended.
export type Failure =
  | {
      readonly kind: 'failed';
      readonly endedAt: string;
      readonly cause: Exclude<FailureCause, { kind: 'not-connected' }>;
    }
  // With no pass.
  | {
      readonly kind: 'failed';
      readonly endedAt?: undefined;
      readonly cause: Exclude<
        FailureCause,
        { kind: 'every-stream' | 'connection' }
      >;
    }
  | {
      readonly kind: 'partial';
      readonly endedAt: string;
      readonly cause: PartialCause;
    };

// Why a connector that is on could not start, which the sync history cannot
// record, and since when.
export type Refusal =
  // This host does not load it, as when its folder is gone.
  | { readonly kind: 'not-loaded'; readonly since: string }
  // The process that imports could not load it, whether this host does or not.
  | { readonly kind: 'not-imported'; readonly since: string }
  | {
      readonly kind: 'not-connected';
      readonly since: string;
      readonly error: string;
      // What the error means; null: it does not tell.
      readonly cause: string | null;
    };

// What the processes that import saved of a connector's errors.
export type SavedCauses = ReturnType<Settings['causes']['of']>;

// What an error means, as the process that caught the error object says it.
export type Meaning =
  | Extract<FailureCause, { kind: 'no-access' | 'no-data' }>
  | { readonly kind: 'site-unreachable'; readonly site: string }
  | { readonly kind: 'no-google-sign-in' };

const savedMeaning: z.ZodType<Meaning> = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('no-access'),
    permission: z.enum(permissions),
  }),
  z.object({ kind: z.literal('no-data') }),
  z.object({ kind: z.literal('site-unreachable'), site: z.string() }),
  z.object({ kind: z.literal('no-google-sign-in') }),
]);

// What errors mean together. One that lacks a permission is enough, since the
// user must turn it on whatever else failed; any other meaning holds only when
// each of them has it.
export function combineMeanings(
  meanings: readonly (Meaning | undefined)[],
): Meaning | undefined {
  const [first, ...others] = meanings;
  return (
    meanings.find((meaning) => meaning?.kind === 'no-access') ??
    (others.every((other) => isDeepStrictEqual(other, first))
      ? first
      : undefined)
  );
}

function readMeaning(saved: string | null | undefined): Meaning | undefined {
  return saved === null || saved === undefined
    ? undefined
    : savedMeaning.parse(JSON.parse(saved));
}

// Whether a stream of the connector lacked a Google sign-in when it ended last.
export function lacksGoogleSignIn({ streams, passes }: SavedCauses): boolean {
  return [...streams, ...passes].some(
    ({ cause }) => readMeaning(cause)?.kind === 'no-google-sign-in',
  );
}

type StreamFailures = {
  // Each with its errors in that attempt, one on each line.
  readonly streams: readonly [StreamFailure, ...StreamFailure[]];
  // When the newest pass in which one of them failed ended, also one that was
  // stopped.
  readonly endedAt: string;
  // What the errors of all of them mean together for the whole connector.
  readonly meaning: Meaning | undefined;
};

// A stream of one connection, whose names no other connection has.
type CopiedStream = { readonly connection: string; readonly stream: string };

// wrote: some of its rows loaded before it failed. A stream that only deleted
// rows is partial in the history too.
type FailedStream = CopiedStream &
  StreamFailure & { readonly wrote: boolean; readonly at: unknown };

// The streams of each connector that failed. causes: what each connector's
// errors mean. begun: for each, from when on its passes count.
export async function readStreamFailures(
  tx: postgres.TransactionSql,
  streams: ReadonlyMap<string, readonly StreamOutcome[]>,
  causes: ReadonlyMap<string, SavedCauses>,
  begun: ReadonlyMap<string, string>,
): Promise<ReadonlyMap<string, StreamFailures>> {
  const wanted = [...streams.values()]
    .flat()
    .filter((outcome) => 'attempt' in outcome);
  if (wanted.length === 0) return new Map();
  const rows = await tx<(FailedStream & { readonly name: string })[]>`
    SELECT split_part(c.connector, ':', 1) AS name, c.connector AS connection,
      c.stream, c.status AS state, c.completed_at AS at,
      (SELECT COALESCE(string_agg(f.failure->>'error', E'\n' ORDER BY f.at), '')
        FROM jsonb_array_elements(c.failures) WITH ORDINALITY f(failure, at)
      ) AS error,
      COALESCE(c.written_count, 0) > 0 AS wrote
    FROM unnest(${wanted.map(({ attempt }) => attempt)}::bigint[],
        ${wanted.map(({ stream }) => stream)}::text[]) wanted(attempt_id, stream)
      JOIN marts.extraction_coverage c USING (attempt_id, stream)
    ORDER BY c.stream COLLATE "C", c.connector COLLATE "C"`;
  const connectors = Array.from(
    Map.groupBy(rows, ({ name }) => name),
    ([name, failed]) => ({
      name,
      failed,
      meaning: combineMeanings(
        failed.map((failure) => streamMeaning(causes.get(name), failure)),
      ),
    }),
  );
  const unreachable = new Set(
    connectors
      .filter(({ meaning }) => meaning?.kind === 'site-unreachable')
      .map(({ name }) => name),
  );
  const succeeded = await readSucceededStreams(
    tx,
    new Map(begun.entries().filter(([name]) => unreachable.has(name))),
  );
  return new Map(
    connectors.map(({ name, failed, meaning }) => {
      const [first, ...others] = failed.map(({ stream, state, error }) => ({
        stream,
        state,
        error,
      }));
      if (first === undefined) throw new TypeError(`${name} has no failure`);
      return [
        name,
        {
          streams: [first, ...others],
          endedAt: latest(failed.map(({ at }) => instant(at))),
          // A site that cannot be reached is the cause of the whole connector,
          // so not while a stream of it stands loaded.
          meaning:
            meaning?.kind === 'site-unreachable' &&
            standsLoaded(causes.get(name), failed, succeeded.get(name) ?? [])
              ? undefined
              : meaning,
        },
      ];
    }),
  );
}

// A failure of a stream that stopped its connection has the connection's cause.
function streamMeaning(
  causes: SavedCauses | undefined,
  { connection, stream, error }: FailedStream,
): Meaning | undefined {
  const saved =
    causes?.streams.find(
      (row) =>
        row.connection === connection &&
        row.stream === stream &&
        row.error === error,
    ) ??
    causes?.passes.find(
      (row) => row.connection === connection && row.error === error,
    );
  return readMeaning(saved?.cause);
}

// Whether a stream of a connector stands loaded, at least in part. One that
// succeeded once does until it fails, or ends in a pass that could not reach
// the site.
function standsLoaded(
  causes: SavedCauses | undefined,
  failed: readonly FailedStream[],
  succeeded: readonly CopiedStream[],
): boolean {
  const ended = [
    ...failed,
    ...(causes?.streams.filter(({ error }) => error === null) ?? []),
  ];
  return (
    failed.some(({ wrote }) => wrote) ||
    succeeded.some(
      ({ connection, stream }) =>
        !ended.some(
          (other) => other.connection === connection && other.stream === stream,
        ),
    )
  );
}

// The streams of each connector named that succeeded once since begun and that
// it still copies.
async function readSucceededStreams(
  tx: postgres.TransactionSql,
  begun: ReadonlyMap<string, string>,
): Promise<ReadonlyMap<string, readonly CopiedStream[]>> {
  if (begun.size === 0) return new Map();
  const rows = await tx<(CopiedStream & { readonly name: string })[]>`
    SELECT begun.name, s.connector AS connection, s.stream
    FROM ${begunRows(tx, begun)}
      JOIN marts.stream_status s ON split_part(s.connector, ':', 1) = begun.name
      JOIN marts.sync_attempts a ON a.attempt_id = s.last_successful_attempt_id
        AND a.started_at >= begun.at`;
  return Map.groupBy(rows, ({ name }) => name);
}

// ISO text in UTC sorts as time.
function latest(instants: readonly string[]): string {
  return instants.reduce((last, next) => (next > last ? next : last));
}

// Why the connector does not load completely, or null when it does. refusal
// shows in place of what the history says. causes: what its errors mean.
//
// A missing permission shows as the failure of the whole connector also when
// some streams loaded. A site that cannot be reached does only when none stands
// loaded, in whole or in part.
export function explainFailure({
  connector,
  refusal,
  causes,
  ended,
  streams,
  failures,
}: {
  readonly connector: string;
  readonly refusal: Refusal | undefined;
  readonly causes: SavedCauses;
  readonly ended: Passes['ended'];
  readonly streams: readonly StreamOutcome[];
  readonly failures: StreamFailures | undefined;
}): Failure | null {
  if (refusal !== undefined)
    return {
      kind: 'failed',
      cause: wholeCause(
        refusal.kind === 'not-connected'
          ? readMeaning(refusal.cause)
          : undefined,
        { kind: 'not-connected', error: refused(connector, refusal) },
      ),
    };
  if (failures !== undefined) {
    const { meaning } = failures;
    const error = streamFailures(failures.streams);
    const endedAt = latest(
      [ended?.completedAt, failures.endedAt].filter(
        (at) => typeof at === 'string',
      ),
    );
    if (
      meaning?.kind === 'no-access' ||
      meaning?.kind === 'site-unreachable' ||
      streams.every(({ state }) => state === 'failed')
    )
      return {
        kind: 'failed',
        endedAt,
        cause: wholeCause(meaning, { kind: 'every-stream', error }),
      };
    return {
      kind: 'partial',
      endedAt,
      cause: partialCause(meaning, error, {
        kind: 'streams',
        of: streams.length,
        failed: failures.streams,
      }),
    };
  }
  if (ended?.state !== 'failed' && ended?.state !== 'partial') return null;
  const { error, completedAt: endedAt } = ended;
  const meaning = readMeaning(
    causes.passes.find((row) => row.error === error)?.cause,
  );
  return meaning?.kind === 'no-access' || ended.state === 'failed'
    ? {
        kind: 'failed',
        endedAt,
        cause: wholeCause(meaning, { kind: 'connection', error }),
      }
    : {
        kind: 'partial',
        endedAt,
        cause: partialCause(meaning, error, { kind: 'connection', error }),
      };
}

// The causes that only say with which errors the whole connector failed.
type UnexplainedCause = Extract<
  FailureCause,
  { kind: 'every-stream' | 'connection' | 'not-connected' }
>;

// Why the whole connector failed. unexplained: the cause when nobody could tell
// what its errors mean together.
function wholeCause<Unexplained extends UnexplainedCause>(
  meaning: Meaning | undefined,
  unexplained: Unexplained,
): Exclude<FailureCause, UnexplainedCause> | Unexplained {
  switch (meaning?.kind) {
    case 'no-access':
    case 'no-data':
      return meaning;
    case 'site-unreachable':
      return { ...meaning, error: unexplained.error };
    // What is not in Google failed too.
    case 'no-google-sign-in':
    case undefined:
      return unexplained;
  }
}

// Why a part of the connector did not load. Only a missing Google sign-in says
// more than which streams failed.
function partialCause(
  meaning: Meaning | undefined,
  error: string,
  unexplained: PartialCause,
): PartialCause {
  return meaning?.kind === 'no-google-sign-in'
    ? { kind: 'no-google-sign-in', error }
    : unexplained;
}

// Why an enabled connector could not start, and what to do about it.
export function refused(name: string, refusal: Refusal): string {
  const remedy = `fix or restore its folder in ${userConnectors}, approve it with approve <folder> when the app runs it, or turn it off with disable ${name}.`;
  switch (refusal.kind) {
    case 'not-loaded':
      return `No connector named ${name} is loaded: ${remedy}`;
    case 'not-imported':
      return `Nothing imports ${name}, since it could not be loaded: ${remedy}`;
    case 'not-connected':
      return refusal.error;
  }
}
