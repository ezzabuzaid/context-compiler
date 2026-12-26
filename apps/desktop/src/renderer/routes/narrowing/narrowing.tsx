import { useKnownConnector } from '../../feed-store.ts';
import { Apply } from './apply.tsx';
import { Attachments } from './attachments.tsx';
import { ChoiceLists } from './choice-lists.tsx';
import { Dates } from './dates.tsx';
import { NarrowingProvider } from './narrowing-provider.tsx';

// What the connector imports, for the user to choose. Only of one that is on,
// because to save it turns the connector on.
export function Narrowing({ connector }: { readonly connector: string }) {
  const known = useKnownConnector(connector);
  if (known?.kind !== 'on') return null;
  const { lists, datedBy, storesFiles } = known.narrowable;
  if (lists.length === 0 && datedBy === null && !storesFiles) return null;
  return (
    <NarrowingProvider connector={connector}>
      <div className="flex flex-col gap-6">
        {lists.length > 0 && <ChoiceLists known={known} />}
        {datedBy !== null && <Dates />}
        {storesFiles && <Attachments />}
        <Apply title={known.title} />
      </div>
    </NarrowingProvider>
  );
}
