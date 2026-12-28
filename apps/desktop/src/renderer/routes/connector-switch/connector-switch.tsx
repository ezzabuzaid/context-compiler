import { Switch } from '@zukhruf/shadcn';

import { Refusal } from '../../components/refusal.tsx';
import { useKnownConnector } from '../../feed-store.ts';
import { useConnectorSwitch } from './connector-switch-context.ts';

export function ConnectorSwitch({ connector }: { readonly connector: string }) {
  const known = useKnownConnector(connector);
  const command = useConnectorSwitch(connector);
  if (known === undefined || command === undefined) return null;
  const { answer, running, asked, run } = command;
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
