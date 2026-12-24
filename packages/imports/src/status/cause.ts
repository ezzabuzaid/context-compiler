import type postgres from 'postgres';

import { userConnectors } from '@workspace/connector-manifest/user-connectors';

import type {
  FailureCause,
  PartialCause,
  StreamFailure,
} from '../lines/connectors.ts';
import type { Passes } from './passes.ts';
import { streamFailures } from './stream-failures.ts';
import type { StreamOutcome } from './streams.ts';

// Why a connector does not load completely.
export type Failure =
  | { readonly kind: 'failed'; readonly cause: FailureCause }
  | { readonly kind: 'partial'; readonly cause: PartialCause };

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
    };

type StreamFailures = readonly [StreamFailure, ...StreamFailure[]];

// The streams of each connector that failed, with the errors of their failures
// in that attempt, one on each line.
export async function readStreamFailures(
  tx: postgres.TransactionSql,
  streams: ReadonlyMap<string, readonly StreamOutcome[]>,
): Promise<ReadonlyMap<string, StreamFailures>> {
  const failed = [...streams.values()]
    .flat()
    .filter((outcome) => 'attempt' in outcome);
  if (failed.length === 0) return new Map();
  const rows = await tx<({ readonly name: string } & StreamFailure)[]>`
    SELECT split_part(c.connector, ':', 1) AS name, c.stream,
      (SELECT string_agg(f.value->>'error', E'\n' ORDER BY f.ordinality)
        FROM jsonb_array_elements(c.failures) WITH ORDINALITY f) AS error
    FROM unnest(${failed.map(({ attempt }) => attempt)}::bigint[],
        ${failed.map(({ stream }) => stream)}::text[]) wanted(attempt_id, stream)
      JOIN marts.extraction_coverage c USING (attempt_id, stream)
    ORDER BY c.stream COLLATE "C", c.connector COLLATE "C"`;
  const failures = new Map<string, StreamFailures>();
  for (const { name, stream, error } of rows) {
    const failure = { stream, error };
    const others = failures.get(name);
    failures.set(name, others === undefined ? [failure] : [...others, failure]);
  }
  return failures;
}

// Why the connector does not load completely, or null when it does. refusal
// shows in place of what the history says. causes: what its errors mean, by the
// text of each; no process saves one yet, so each failure shows as its text.
export function explainFailure({
  connector,
  refusal,
  ended,
  streams,
  failures,
}: {
  readonly connector: string;
  readonly refusal: Refusal | undefined;
  readonly causes: ReadonlyMap<string, string>;
  readonly ended: Passes['ended'];
  readonly streams: readonly StreamOutcome[];
  readonly failures: StreamFailures | undefined;
}): Failure | null {
  if (refusal !== undefined)
    return {
      kind: 'failed',
      cause: { kind: 'not-connected', error: refused(connector, refusal) },
    };
  if (failures !== undefined)
    return streams.every(({ state }) => state === 'failed')
      ? {
          kind: 'failed',
          cause: { kind: 'every-stream', error: streamFailures(failures) },
        }
      : {
          kind: 'partial',
          cause: { kind: 'streams', of: streams.length, failed: failures },
        };
  switch (ended?.state) {
    case 'failed':
      return {
        kind: 'failed',
        cause: { kind: 'every-stream', error: ended.error },
      };
    case 'partial':
      return {
        kind: 'partial',
        cause: { kind: 'connection', error: ended.error },
      };
    default:
      return null;
  }
}

// Why an enabled connector could not start, and what to do about it.
function refused(name: string, refusal: Refusal): string {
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
