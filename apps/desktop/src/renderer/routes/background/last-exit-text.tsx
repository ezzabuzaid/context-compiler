import type { LastExit } from '../../../contract/background-sync.ts';

// What follows "last exit:".
export function LastExitText({
  lastExit,
}: {
  readonly lastExit: Exclude<LastExit, { kind: 'unknown' }>;
}) {
  switch (lastExit.kind) {
    case 'code':
      return <span>code {lastExit.code}</span>;
    case 'signal':
      return <span>signal {lastExit.signal}</span>;
    case 'system':
      return <span>ended by macOS ({lastExit.reason})</span>;
  }
}
