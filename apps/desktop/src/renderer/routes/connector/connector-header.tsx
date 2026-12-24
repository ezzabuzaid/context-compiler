import { Spinner } from '@zukhruf/shadcn';
import { RotateCw } from 'lucide-react';

import { ConnectorIcon } from '../../components/connector-icon.tsx';
import { ConnectorState } from '../../components/connector-state.tsx';
import { useImports, useKnownConnector } from '../../feed-store.ts';
import { useConnectorSwitch } from '../connector-switch/connector-switch-context.ts';
import { ConnectorSwitch } from '../connector-switch/connector-switch.tsx';
import { TurningOn } from '../connector-switch/turning-on.tsx';
import { SyncButton } from '../sync/sync-button.tsx';
import { ConnectorFacts } from './connector-facts.tsx';

export function ConnectorHeader({ connector }: { readonly connector: string }) {
  const known = useKnownConnector(connector);
  const { asked } = useConnectorSwitch();
  if (known === undefined) return <NoConnector name={connector} />;
  return (
    <div className="flex items-center gap-4">
      <ConnectorIcon title={known.title} size="lg" />
      <div className="me-auto">
        <h2 className="text-xl font-semibold">{known.title}</h2>
        <div className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
          {asked === true ? (
            <TurningOn />
          ) : (
            <>
              <ConnectorState connector={connector} />
              <ConnectorFacts connector={connector} />
            </>
          )}
        </div>
      </div>
      <SyncButton icon={RotateCw}>Sync</SyncButton>
      <ConnectorSwitch connector={connector} />
    </div>
  );
}

// Nothing is known of it: the connectors are not read yet, or none has this
// name, as after an own connector was removed.
function NoConnector({ name }: { readonly name: string }) {
  const imports = useImports();
  if (imports.kind === 'reading') return <Spinner />;
  if (imports.kind === 'ended') return null;
  return (
    <h2 className="text-xl font-semibold">No connector is named {name}</h2>
  );
}
