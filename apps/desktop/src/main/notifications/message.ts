import type { LastingProblem } from '../../contract/alerts.ts';
import type { FailureCause } from '../../contract/connectors.ts';
import type { OpenFeed } from '../../contract/feed.ts';
import { googleLoss, googleStates } from '../../contract/google-words.ts';
import { moment } from '../../contract/moment.ts';
import { type Need, needs } from '../../contract/needs.ts';
import { accessName } from '../../contract/permission-names.ts';
import { streamCounts } from '../../contract/stream-counts.ts';

type Message = { readonly title: string; readonly body: string };

// What a notification says of a problem. None when the problem does not wait
// for the user: the connector is off, or it fails for a permission, which is a
// problem of its own. Unknown while the feed has not read what tells that. A
// connector that only lacks the Google sign-in has no failure of its own, so its
// problem is told as that need, and not at all once the user has signed in.
export function message(
  feed: OpenFeed,
  problem: LastingProblem,
): Message | 'none' | 'unknown' {
  if (feed.permissions.kind === 'reading') return 'unknown';
  const need = needs(feed).find((other) => isAbout(other, problem));
  switch (need?.kind) {
    case 'permission': {
      const { permission, stopped } = need;
      return {
        title: `${accessName(permission.permission)} is off`,
        body: `${stopped === 1 ? '1 connector' : `${stopped} connectors`} cannot sync until you turn it on for Context Compiler.`,
      };
    }
    case 'google':
      return {
        title: `Google account · ${googleStates[need.google.kind]}`,
        body: `${googleLoss(need.waiting.map(({ title }) => title))} until you sign in.`,
      };
    case 'failed':
      return {
        title: `${need.connector.title} has failed since ${moment(problem.since)}`,
        body: failure(need.connector.title, need.state.cause),
      };
    case 'partial':
      return {
        title: `${need.connector.title} has partly failed since ${moment(problem.since)}`,
        body: partialFailure(need.state.cause),
      };
    default:
      return isKnown(feed, problem) ? 'none' : 'unknown';
  }
}

// Whether the feed has read all that could make the problem a need. How the
// passes of a connector went is in the warehouse, so it is unknown without it.
function isKnown(
  { imports, google }: OpenFeed,
  problem: LastingProblem,
): boolean {
  return problem.kind === 'permission'
    ? imports.kind !== 'reading'
    : imports.kind === 'reachable' && google.kind !== 'reading';
}

function isAbout(need: Need, problem: LastingProblem): boolean {
  switch (need.kind) {
    case 'permission':
      return (
        problem.kind === 'permission' &&
        problem.permission === need.permission.permission
      );
    case 'failed':
    case 'partial':
      return (
        problem.kind === 'connector' &&
        problem.connector === need.connector.connector
      );
    case 'google':
      return (
        problem.kind === 'connector' &&
        need.waiting.some(({ connector }) => connector === problem.connector)
      );
    case 'warehouse':
    case 'voice-notes':
    case 'instagram':
      return false;
  }
}

function partialFailure(
  cause: Extract<Need, { kind: 'partial' }>['state']['cause'],
): string {
  switch (cause.kind) {
    case 'streams':
      return `${streamCounts(cause)}.`;
    case 'connection':
      return cause.error;
  }
}

function failure(title: string, cause: FailureCause): string {
  switch (cause.kind) {
    case 'no-access':
      return `${accessName(cause.permission)} was off for Context Compiler.`;
    case 'no-data':
      return `${title} has no data on this Mac.`;
    case 'site-unreachable':
      return `Cannot read ${cause.site}.`;
    case 'every-stream':
    case 'connection':
    case 'not-connected':
      return cause.error;
  }
}
