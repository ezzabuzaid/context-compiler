import type { LastExit } from '../../../contract/background-sync.ts';

export function LastExitText({ lastExit }: { readonly lastExit: LastExit }) {
  switch (lastExit.kind) {
    case 'code':
      return <span>Last exit: code {lastExit.code}</span>;
    case 'signal':
      return <span>Last exit: signal {lastExit.signal}</span>;
    case 'system':
      return <span>Ended by macOS: {lastExit.reason}</span>;
    case 'unknown':
      return <span>launchd did not say how the last run ended</span>;
  }
}
