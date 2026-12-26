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
    <div className="@container">
      {/* In a narrow window a refusal goes below the header, as in the bar of
          AppShell. */}
      <div className="flex items-center gap-4 @max-2xl:flex-wrap @max-2xl:*:has-[[role=alert]]:order-last @max-2xl:*:has-[[role=alert]]:max-w-none @max-2xl:*:has-[[role=alert]]:basis-full">
        <ConnectorIcon title={known.title} size="lg" />
        <div className="me-auto flex flex-col gap-1 @max-2xl:flex-1">
          <h2 className="text-xl font-semibold">{known.title}</h2>
          {/* The row starts one separator to the left of what is seen, so the
              separator of a fact that wraps to a new line is clipped. With no
              state and no fact there is no row. */}
          <div className="hidden overflow-x-clip text-sm text-muted-foreground has-[span]:block">
            <div className="-ms-4 flex flex-wrap items-center">
              <div className="ps-4">
                {asked === true ? (
                  <TurningOn />
                ) : (
                  <ConnectorState connector={connector} />
                )}
              </div>
              {asked !== true && <ConnectorFacts connector={connector} />}
            </div>
          </div>
        </div>
        <SyncButton icon={RotateCw}>Sync</SyncButton>
        <ConnectorSwitch connector={connector} />
      </div>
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
