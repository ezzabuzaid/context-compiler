import { useKnownConnector } from '../../feed-store.ts';
import { Apply } from './apply.tsx';
import { Attachments } from './attachments.tsx';
import { ChoiceLists } from './choice-lists.tsx';
import { Dates } from './dates.tsx';
import { NarrowingProvider } from './narrowing-provider.tsx';

// What the connector imports, for the user to choose. One that is off only
// shows it, because to save it turns the connector on.
export function Narrowing({ connector }: { readonly connector: string }) {
  const known = useKnownConnector(connector);
  if (known === undefined) return null;
  const on = known.kind === 'on';
  const { lists, datedBy, storesFiles } = known.narrowable;
  // To read the options makes macOS ask for access, and Instagram for the key
  // of the browser. Nobody asked for that of one that was never set up.
  const listed = lists.length > 0 && (on || known.narrowing !== null);
  if (!listed && datedBy === null && !storesFiles) return null;
  return (
    // key: the changes that were not applied end when it turns off.
    <NarrowingProvider key={known.kind} connector={connector}>
      <div className="flex flex-col gap-6">
        {listed && <ChoiceLists known={known} />}
        {datedBy !== null && <Dates />}
        {storesFiles && <Attachments />}
        {on && <Apply title={known.title} />}
      </div>
    </NarrowingProvider>
  );
}
