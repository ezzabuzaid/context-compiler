import { Switch } from '@zukhruf/shadcn';

import { Refusal } from '../../components/refusal.tsx';
import { useKnownConnector } from '../../feed-store.ts';
import { useConnectorSwitch } from './connector-switch-context.ts';

export function ConnectorSwitch({ connector }: { readonly connector: string }) {
  const known = useKnownConnector(connector);
  const { answer, running, asked, run } = useConnectorSwitch();
  if (known === undefined) return null;
  return (
    <>
      <div className="max-w-xs empty:hidden">
        <Refusal answer={answer} />
      </div>
      <Switch
        aria-label={`Sync ${known.title}`}
        checked={asked ?? known.kind === 'on'}
        disabled={running}
        onCheckedChange={run}
      />
    </>
  );
}
