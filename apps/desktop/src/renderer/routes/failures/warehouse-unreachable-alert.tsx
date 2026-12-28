import { useImports } from '../../feed-store.ts';
import { PageAlert } from './page-alert.tsx';

export function WarehouseUnreachableAlert() {
  const imports = useImports();
  if (imports.kind !== 'unreachable') return null;
  return (
    <PageAlert title="Cannot reach the warehouse." error={imports.error} />
  );
}
